/**
 * Server-side run_scope contract (C1). Pure: no I/O, no Express, no secrets in output.
 *
 *   parseRunScope(raw)            narrow validation of what a client may send
 *   previewRunScope({payload,...}) resolve a plan and return a safe, non-executing preview
 *
 * What the client may send (exactly these keys, nothing else):
 *
 *   { mode: 'wizard' | 'quick-only' | 'quick-plus-selected',
 *     entry: 'configure-aap' | 'configure-openshift' | 'install-aap',   // required unless wizard
 *     includeActions: string[],   // only known aap.* operation ids
 *     excludeActions: string[] }  // only known aap.* operation ids
 *
 * The client never sends results. Any key such as `included`, `excluded`, `plan`, `effectiveData`
 * or `fingerprint` is rejected, not ignored, so a result list can never be trusted by accident.
 *
 * The preview never returns the effective configuration, credentials, secret slot paths or any
 * hash. It returns what would run, what would not, and why. It persists nothing and starts
 * nothing. Execution of a focused scope stays blocked until C4.
 */

import {
  ACTION_IDS,
  OPENSHIFT_CLUSTER_PREP,
  QUICK_ACTION_MAP,
  RUN_ENTRIES,
  RUN_MODES,
  RUN_PLAN_VERSION,
  resolveRunPlan
} from './runPlan.mjs';
import { PLATFORM_GROUPS } from './effectiveSelection.mjs';

export const RUN_SCOPE_ALLOWED_KEYS = Object.freeze(['mode', 'entry', 'includeActions', 'excludeActions']);

/** Operation ids a client may name. Components and options are not nameable: they are all-or-nothing. */
export const RUN_SCOPE_ACTION_ALLOWLIST = Object.freeze(Object.values(ACTION_IDS));

/**
 * OpenShift cluster-preparation operations (nfs_csi, iscsi_csi, ...). A client may EXCLUDE one
 * from a run. Inclusion is never by id: it follows from the option being saved and selected.
 */
export const RUN_SCOPE_CLUSTER_CHANGE_IDS = Object.freeze(
  Object.keys(OPENSHIFT_CLUSTER_PREP).map((option) => `cluster:openshift/${option}`)
);

const MAX_LIST = 16;

/** Why the preview still says focused execution is not available. Shown with the preview (UI not wired until C4). */
export const SCOPED_EXECUTION_NOT_ENABLED = Object.freeze({
  code: 'scoped-execution-not-enabled',
  reason: 'Running a focused scope is not enabled yet. Preview only. Use the full wizard run, or wait for scoped execution to be enabled.'
});

/**
 * C3B-2: a focused scope is accepted only by Bootstrap (POST /api/bootstrap). Every other
 * execution endpoint answers with this, under the same code as before, and consumes nothing.
 */
export const SCOPED_EXECUTION_ENDPOINT_NOT_ELIGIBLE = Object.freeze({
  code: 'scoped-execution-not-enabled',
  reason: 'A focused scope can only run through Bootstrap (POST /api/bootstrap) after a review. This endpoint does not accept one.'
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @returns {{ok: true, present: boolean, scope: object|null} | {ok: false, errors: {code: string, field: string, message: string}[]}}
 */
export function parseRunScope(raw) {
  if (raw === undefined || raw === null) return { ok: true, present: false, scope: null };
  const errors = [];
  const fail = (code, field, message) => errors.push({ code, field, message });

  if (!isPlainObject(raw)) {
    return { ok: false, errors: [{ code: 'malformed', field: 'run_scope', message: 'run_scope must be an object.' }] };
  }
  Object.keys(raw).forEach((key) => {
    if (!RUN_SCOPE_ALLOWED_KEYS.includes(key)) {
      fail('unknown-field', key, `run_scope.${key} is not accepted. Allowed: ${RUN_SCOPE_ALLOWED_KEYS.join(', ')}. Results are never accepted from the client.`);
    }
  });

  const mode = raw.mode === undefined || raw.mode === null ? 'wizard' : raw.mode;
  if (typeof mode !== 'string' || !RUN_MODES.includes(mode)) {
    fail('unsupported-mode', 'mode', `run_scope.mode must be one of: ${RUN_MODES.join(', ')}.`);
  }

  let entry = null;
  if (raw.entry !== undefined && raw.entry !== null && raw.entry !== '') {
    if (typeof raw.entry !== 'string' || !RUN_ENTRIES.includes(raw.entry)) {
      fail('unsupported-entry', 'entry', `run_scope.entry must be one of: ${RUN_ENTRIES.join(', ')}.`);
    } else {
      entry = raw.entry;
    }
  }
  if (typeof mode === 'string' && RUN_MODES.includes(mode) && mode !== 'wizard' && !entry
    && !errors.some((e) => e.field === 'entry')) {
    fail('missing-entry', 'entry', `run_scope.mode "${mode}" needs a Quick Action entry.`);
  }

  const readList = (field, { exclusion }) => {
    const value = raw[field];
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      fail('malformed', field, `run_scope.${field} must be an array of operation ids.`);
      return [];
    }
    if (value.length > MAX_LIST) {
      fail('too-many', field, `run_scope.${field} accepts at most ${MAX_LIST} ids.`);
      return [];
    }
    const out = [];
    value.forEach((id) => {
      const allowed = typeof id === 'string'
        && (RUN_SCOPE_ACTION_ALLOWLIST.includes(id) || (exclusion && RUN_SCOPE_CLUSTER_CHANGE_IDS.includes(id)));
      if (!allowed) {
        const looksLikeComponent = typeof id === 'string' && (id.startsWith('component:') || id.startsWith('option:'));
        fail(
          looksLikeComponent && exclusion ? 'unsupported-exclusion' : 'unsupported-action',
          field,
          looksLikeComponent && exclusion
            ? 'Components and options cannot be excluded one by one. Use a Quick Action scope or deselect them in Step 4.'
            : 'run_scope names an operation id that is not supported.'
        );
        return;
      }
      if (!out.includes(id)) out.push(id);
    });
    return out;
  };
  const includeActions = readList('includeActions', { exclusion: false });
  const excludeActions = readList('excludeActions', { exclusion: true });

  includeActions.filter((id) => excludeActions.includes(id)).forEach(() => {
    fail('include-exclude-conflict', 'includeActions', 'An operation cannot be both included and excluded.');
  });
  if (mode === 'wizard' && includeActions.length > 0) {
    fail('invalid-combination', 'includeActions', 'includeActions only applies to a Quick Action scope.');
  }
  const owns = entry ? QUICK_ACTION_MAP[entry] : null;
  if (owns && mode !== 'wizard') {
    includeActions.forEach((id) => {
      if (id === ACTION_IDS.controllerApply) return; // reported as a limitation when the engine cannot run it
      const known = owns.invokes.includes(id);
      if (!known) {
        fail('invalid-combination', 'includeActions', `"${entry}" does not invoke the requested operation.`);
      }
    });
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, present: true, scope: { mode, entry, includeActions, excludeActions } };
}

const text = (value) => (typeof value === 'string' ? value : '');

function copyOperation(op) {
  const out = {
    id: text(op.id),
    kind: text(op.kind),
    label: text(op.label)
  };
  ['group', 'app', 'option', 'tab', 'code', 'enforcedBy', 'reason', 'effect', 'behavior', 'flag'].forEach((key) => {
    if (typeof op[key] === 'string' && op[key]) out[key] = op[key];
  });
  if (Array.isArray(op.sources)) out.sources = op.sources.map(text);
  if (typeof op.separable === 'boolean') out.separable = op.separable;
  if (typeof op.mutates === 'boolean') out.mutates = op.mutates;
  if (Array.isArray(op.effects)) {
    out.effects = op.effects.map((e) => ({
      object: text(e.object),
      behavior: text(e.behavior),
      detail: text(e.detail),
      evidence: text(e.evidence)
    }));
  }
  return out;
}

function copyEdit(edit) {
  if (!isPlainObject(edit)) return null;
  return { workspace: text(edit.workspace), tab: edit.tab ? text(edit.tab) : null, field: edit.field ? text(edit.field) : null };
}

/**
 * Whitelist copy of a plan. Anything not named here (effectiveData, secretSlots, fingerprint,
 * bundle internals) is dropped, so a new plan field can never leak by being added.
 */
export function serializePlanPreview(plan, { execution, extraConflicts = [] } = {}) {
  const blocked = execution || null;
  return {
    version: RUN_PLAN_VERSION,
    preview: true,
    scope: {
      mode: text(plan.scope.requested.mode),
      entry: plan.scope.requested.entry ? text(plan.scope.requested.entry) : null,
      includeActions: plan.scope.requested.includeActions.map(text),
      excludeActions: plan.scope.requested.excludeActions.map(text)
    },
    engine: text(plan.engine),
    engineReason: text(plan.scope.executable.engineReason),
    // Can the engine honor this scope as requested.
    executable: plan.canExecute === true,
    // Does the server support executing this scope, and where. This is capability, not readiness:
    // `executable` (above) says the plan can run, a valid review token says this request may.
    // A client enables Run only when all three hold.
    executionEnabled: !blocked,
    execution: blocked
      ? { enabled: false, code: blocked.code, reason: blocked.reason }
      : { enabled: true, endpoint: '/api/bootstrap', method: 'POST' },
    included: plan.included.map(copyOperation),
    excluded: plan.excluded.map(copyOperation),
    dependencies: plan.dependencies.map((d) => ({
      id: text(d.id),
      label: text(d.label),
      satisfied: d.satisfied === true,
      missing: Array.isArray(d.missing) ? d.missing.map(text) : [],
      autoIncluded: d.autoIncluded === true,
      requiredBy: Array.isArray(d.requiredBy) ? d.requiredBy.map(text) : []
    })),
    conflicts: [...plan.conflicts, ...extraConflicts].map((c) => ({
      id: text(c.id),
      code: text(c.code),
      severity: text(c.severity),
      message: text(c.message),
      operations: Array.isArray(c.operations) ? c.operations.map(text) : [],
      edit: copyEdit(c.edit)
    })),
    limitations: plan.limitations.map((l) => ({
      code: text(l.code),
      operation: text(l.operation),
      requested: text(l.requested),
      executable: text(l.executable),
      reason: text(l.reason),
      evidence: text(l.evidence)
    })),
    sideEffects: plan.sideEffects.map((s) => ({
      operation: text(s.operation),
      effect: text(s.effect),
      separable: s.separable !== false,
      evidence: text(s.evidence)
    })),
    preparation: plan.preparation ? {
      normalized: plan.preparation.normalized === true,
      consistent: plan.preparation.consistent === true,
      replayStable: plan.preparation.replayStable === true,
      drift: Array.isArray(plan.preparation.drift) ? plan.preparation.drift.map(text) : []
    } : null,
    issues: plan.issues.map((i) => ({
      id: text(i.id),
      code: text(i.code),
      severity: text(i.severity),
      message: text(i.message),
      edit: copyEdit(i.edit)
    }))
  };
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Catalog check, said in advance. `normalizeSelection` is the server's own prune step
 * (component-selection.js through server.js), run on a COPY in which every platform group is
 * selected, so only the catalog and promotion rules apply here. Whether a group is selected is
 * Step 4's decision and is handled by the strict resolver, not here. Apps the server would drop
 * because they are not in a catalog are reported as a conflict, never silently omitted.
 */
function applyCatalogSelection(payload, normalizeSelection) {
  const pruned = clonePlain(payload);
  const components = Array.isArray(pruned.components) ? pruned.components : [];
  if (!components.includes('all')) pruned.components = [...new Set([...components, ...PLATFORM_GROUPS])];
  normalizeSelection(pruned);
  const data = clonePlain(payload);
  if (isPlainObject(pruned.component_apps)) data.component_apps = pruned.component_apps;
  const ignored = [];
  const before = isPlainObject(payload.component_apps) ? payload.component_apps : {};
  Object.keys(before).sort().forEach((group) => {
    const kept = Array.isArray(pruned.component_apps?.[group]) ? pruned.component_apps[group] : [];
    const apps = (Array.isArray(before[group]) ? before[group] : [])
      .filter((app) => typeof app === 'string' && !kept.includes(app));
    if (apps.length > 0) ignored.push({ group, apps });
  });
  const conflicts = ignored.map(({ group, apps }) => ({
    id: `selection:${group}-apps-ignored-by-server`,
    code: 'saved-apps-ignored-by-server',
    severity: 'warning',
    message: `${apps.join(', ')} ${apps.length === 1 ? 'is' : 'are'} saved under ${group} but ${apps.length === 1 ? 'is' : 'are'} not in the ${group} catalog, so the server ignores ${apps.length === 1 ? 'it' : 'them'} when Bootstrap runs.`,
    operations: [],
    edit: { workspace: 'components', tab: null, field: null }
  }));
  return { data, conflicts };
}

const sortedIds = (ops) => (Array.isArray(ops) ? ops.map((o) => o.id).sort() : []);

/** What would run, as comparable facts. Ignores sources, wording and ordering. */
function operationSignature(plan) {
  return { engine: plan.engine, included: sortedIds(plan.included) };
}

function signatureDrift(expected, actual) {
  const drift = [];
  if (expected.engine !== actual.engine) drift.push(`engine:${expected.engine}->${actual.engine}`);
  expected.included.filter((id) => !actual.included.includes(id)).forEach((id) => drift.push(`dropped:${id}`));
  actual.included.filter((id) => !expected.included.includes(id)).forEach((id) => drift.push(`added:${id}`));
  return drift;
}

/**
 * Handoff check (C3B-2). After the handler has applied its own execution-time steps to the
 * prepared payload (placeholder stripping, selected-app pruning, verbosity), confirm that what is
 * about to be persisted and run still has the engine and operations the review token was issued
 * for. Pure. Never returns the payload.
 *
 * Re-resolves under the same execution scope the plan was prepared with (wizard or focused), so
 * include/exclude boundaries stay in force. A wizard-only empty scope is only the fallback when
 * no execution scope was attached (legacy callers).
 *
 * @returns {{ok: true} | {ok: false, drift: string[]}}
 */
export function verifyHandoff(plan, data) {
  if (!plan || !plan.finalPlan || !isPlainObject(data)) return { ok: false, drift: ['no-final-plan'] };
  try {
    const handoffScope = plan.executionScope || {
      mode: 'wizard',
      entry: null,
      includeActions: [],
      excludeActions: []
    };
    const actual = resolveRunPlan({ data: clonePlain(data), scope: handoffScope, selection: 'strict' });
    const drift = signatureDrift(operationSignature(plan.finalPlan), operationSignature(actual));
    return drift.length === 0 ? { ok: true } : { ok: false, drift };
  } catch (error) {
    return { ok: false, drift: ['handoff-check-failed'] };
  }
}

function attachHidden(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: false, writable: false, configurable: false });
}

/**
 * The canonical execution pipeline (C3A). Shared by the preview, the review check and, later,
 * execution. Pure: writes nothing, persists nothing, starts nothing.
 *
 *   1. validate the payload and run_scope
 *   2. catalog check of saved apps (server prune on a copy)
 *   3. resolve with STRICT selection: legacy hub flags normalized, Step 4 is the only thing that
 *      selects a group, exclusions and dependencies applied to a copy, cluster-prep flags and
 *      hub-only flags written explicitly
 *   4. normalize that effective copy with the server's own normalization (`normalizePayload`)
 *   5. resolve the normalized copy again (and a second normalize pass) under the **same**
 *      execution scope as step 3 — wizard stays wizard; focused keeps include/exclude — and
 *      require the same engine and the same operations every time
 *   6. the normalized copy is the final effective payload (never returned, never persisted)
 *
 * `plan.finalPlan`, `plan.preparedPayload`, and `plan.executionScope` are non-enumerable.
 * `finalPlan` / `preparedPayload` hold credentials.
 *
 * @returns {{ok: true, plan: object, scope: object, extraConflicts: object[]} | {ok: false, status: 400, body: object}}
 */
export function resolveScopedPlan({ payload, runScope, normalizeSelection, normalizePayload } = {}) {
  if (!isPlainObject(payload)) {
    return { ok: false, status: 400, body: { ok: false, code: 'invalid-payload', error: 'payload must be the wizard configuration object.' } };
  }
  const parsed = parseRunScope(runScope);
  if (!parsed.ok) {
    return { ok: false, status: 400, body: { ok: false, code: 'invalid-run-scope', errors: parsed.errors } };
  }
  const scope = parsed.scope || { mode: 'wizard', entry: null, includeActions: [], excludeActions: [] };
  let data = payload;
  let extraConflicts = [];
  if (typeof normalizeSelection === 'function') {
    const server = applyCatalogSelection(payload, normalizeSelection);
    data = server.data;
    extraConflicts = server.conflicts;
  }
  const plan = resolveRunPlan({ data, scope, selection: 'strict' });

  const preparation = { normalized: false, consistent: true, replayStable: true, drift: [] };
  if (typeof normalizePayload === 'function') {
    preparation.normalized = true;
    try {
      const expected = operationSignature(plan);
      const first = normalizePayload(clonePlain(plan.effectiveData));
      const second = normalizePayload(clonePlain(first));
      // Same scope as the reviewed plan — never re-open a focused include/exclude set as a
      // bare wizard. Wizard mode keeps mode: wizard with its own include/exclude.
      const finalPlan = resolveRunPlan({ data: first, scope, selection: 'strict' });
      const replayPlan = resolveRunPlan({ data: second, scope, selection: 'strict' });
      preparation.drift = signatureDrift(expected, operationSignature(finalPlan));
      const replayDrift = signatureDrift(expected, operationSignature(replayPlan));
      // The operation set must survive a second normalization. Cosmetic differences between the
      // two passes (derived `platform`, the order of a collection list) do not change what runs
      // and are not compared.
      preparation.replayStable = replayDrift.length === 0;
      preparation.consistent = preparation.drift.length === 0 && preparation.replayStable;
      attachHidden(plan, 'finalPlan', finalPlan);
      attachHidden(plan, 'preparedPayload', first);
      attachHidden(plan, 'executionScope', scope);
    } catch (error) {
      // Do not echo the message: it could quote configuration.
      preparation.consistent = false;
      preparation.drift = ['normalization-failed'];
    }
    if (!preparation.consistent) {
      plan.issues.push({
        id: 'preparation:execution-plan-drift',
        code: 'execution-plan-drift',
        severity: 'error',
        message: preparation.drift.length > 0
          ? 'Bootstrap normalization would change what runs, so this plan cannot be executed as reviewed.'
          : 'Normalizing the prepared configuration a second time (a CLI replay) gives a different result, so this plan cannot be executed as reviewed.',
        edit: null
      });
      plan.canExecute = false;
    }
  }
  plan.preparation = preparation;
  return { ok: true, plan, scope, extraConflicts };
}

/**
 * Resolve and return a safe preview. `payload` is the wizard configuration the client holds.
 * It is read, never changed, never stored.
 *
 * `normalizeSelection(copy)` (optional) is the server's selection prune and `normalizePayload`
 * (optional) its full payload normalization. When given, the plan is resolved against what the
 * server would actually run, and verified against it (see resolveScopedPlan).
 *
 * `reviewTokens` (optional, src/reviewToken.mjs) issues a stale-plan token, and only when the
 * scope is executable as asked. The token is opaque. No credential-derived value is returned.
 *
 * @returns {{status: number, body: object}}
 */
export function previewRunScope({ payload, runScope, normalizeSelection, normalizePayload, reviewTokens, focusedExecution } = {}) {
  const resolved = resolveScopedPlan({ payload, runScope, normalizeSelection, normalizePayload });
  if (!resolved.ok) return { status: resolved.status, body: resolved.body };
  const { plan, scope, extraConflicts } = resolved;
  // `focusedExecution.enabled` is the server's capability for focused Bootstrap scopes (C3B-2).
  // Without it (the default) a focused scope is reported as preview-only. A legacy scope always
  // runs through Bootstrap as before.
  const execution = !isFocusedScope(scope) || focusedExecution?.enabled === true
    ? null
    : SCOPED_EXECUTION_NOT_ENABLED;
  const body = { ok: true, ...serializePlanPreview(plan, { execution, extraConflicts }) };
  if (reviewTokens) {
    const issued = reviewTokens.issue({ plan, scope });
    body.review = issued
      ? { kind: 'stale-plan-detector', token: issued.token, expiresAt: issued.expiresAt, ttlSeconds: issued.ttlSeconds }
      : { kind: 'stale-plan-detector', token: null, reason: 'scope-not-executable' };
  }
  return { status: 200, body };
}

/**
 * Check a review token against the request being submitted. Non-consuming and non-executing.
 * The plan is prepared again from the submitted payload and scope, through the same pipeline as
 * the preview. A stale review is a 409 with a reason. It never produces a replacement plan or
 * token. A malformed request is a 400.
 *
 * @returns {{status: number, body: object}}
 */
export function verifyRunScopeReview({ payload, runScope, reviewToken, normalizeSelection, normalizePayload, reviewTokens, consume = false } = {}) {
  if (!reviewTokens) {
    return { status: 500, body: { ok: false, code: 'review-unavailable', error: 'Review tokens are not available.' } };
  }
  const resolved = resolveScopedPlan({ payload, runScope, normalizeSelection, normalizePayload });
  if (!resolved.ok) return { status: resolved.status, body: resolved.body };
  const { plan, scope } = resolved;
  const check = consume
    ? reviewTokens.consume({ token: reviewToken, plan, scope })
    : reviewTokens.verify({ token: reviewToken, plan, scope });
  if (!check.ok) {
    return { status: check.status, body: { ok: false, code: check.code, reason: check.reason, error: check.message } };
  }
  return { status: 200, body: { ok: true, valid: true, expiresAt: check.expiresAt, consumed: consume === true } };
}

/**
 * A scope that changes what runs. Quick Action modes do. So does a wizard scope that names
 * operations to leave out (the VM-only run that excludes Galaxy): it is not the legacy
 * "run everything saved" request, so it needs a review and cannot be executed as everything.
 */
export function isFocusedScope(scope) {
  if (!isPlainObject(scope)) return false;
  return scope.mode !== 'wizard'
    || (Array.isArray(scope.excludeActions) && scope.excludeActions.length > 0)
    || (Array.isArray(scope.includeActions) && scope.includeActions.length > 0);
}

const EXECUTION_CONTROL_KEYS = ['run_scope', 'review_token'];

/**
 * Guard for execution endpoints. A focused scope is rejected there (never run as "everything")
 * unless the endpoint says focused execution is enabled for it, in which case the body is passed
 * on untouched for the acceptance step (src/executionAcceptance.mjs). A legacy request (no scope,
 * or a plain wizard scope) is accepted and its control keys (`run_scope`, `review_token`) are
 * removed so neither can reach a persisted artifact or a log. An invalid scope is a 400.
 *
 * @returns {{ok: true, body: object} | {ok: false, status: number, body: object}}
 */
export function guardExecutionRunScope(body, { focusedExecutionEnabled = false } = {}) {
  if (!isPlainObject(body) || !EXECUTION_CONTROL_KEYS.some((key) => Object.prototype.hasOwnProperty.call(body, key))) {
    return { ok: true, body };
  }
  let scope = null;
  if (Object.prototype.hasOwnProperty.call(body, 'run_scope')) {
    const parsed = parseRunScope(body.run_scope);
    if (!parsed.ok) {
      return { ok: false, status: 400, body: { ok: false, code: 'invalid-run-scope', errors: parsed.errors } };
    }
    scope = parsed.scope;
  }
  if (isFocusedScope(scope)) {
    if (focusedExecutionEnabled === true) return { ok: true, body };
    return {
      ok: false,
      status: 409,
      body: { ok: false, code: SCOPED_EXECUTION_ENDPOINT_NOT_ELIGIBLE.code, error: SCOPED_EXECUTION_ENDPOINT_NOT_ELIGIBLE.reason }
    };
  }
  const rest = { ...body };
  EXECUTION_CONTROL_KEYS.forEach((key) => { delete rest[key]; });
  return { ok: true, body: rest };
}
