/**
 * Legacy "Run AAP tabs only" (aap.standalone_run) as the server actually executes it.
 *
 * One definition for every Step 5 / Step 6 / fingerprint consumer. Before this module,
 * eight places each re-implemented "is this a standalone run" as an OR of three flags, while
 * server.js applies precedence rules. Review and execution could therefore disagree.
 *
 * What the server does (normalizePreflightPayload, syncAapStandaloneFields, aapStandaloneRun),
 * and what execution uses: handleScaffoldingRequest calls aapStandaloneRun() on the FINAL
 * normalized payload to pick the hub-only flags and selectedComponents='hub_update'.
 *
 *   hub.update_only defined:  final = standalone_run===true || hub.update_only===true
 *   hub.update_only absent:   final = standalone_run when defined, else
 *                                      hub_update_collection_only===true
 *
 * Known server inconsistency (pinned by tests, not changed here): when standalone_run is
 * explicitly false but hub.update_only is true, normalizePreflightPayload decides about
 * stripping components BEFORE it re-applies hub.update_only, so the components stay in the
 * written JSON while the run executes with hub-only flags (no component playbooks are
 * generated). The UI never produces this combination; only a hand-edited or legacy file can.
 * Review describes the execution (hub-only, no components) and ignores the inert leftovers.
 *
 * Pure. Never mutates its input. The saved form keeps its components; only the effective
 * copy used for "what will run" has them removed.
 *
 * The server stays the authority. tests/standalone-run-review-agreement.test.mjs runs the
 * real server.js functions against the same fixtures to keep this file honest.
 */

const EMPTY_COMPONENT_APPS = Object.freeze({
  openshift: [],
  rhel: [],
  patching: [],
  aws: [],
  provision: [],
  satellite: []
});

/** @returns {boolean} true when the server executes this payload as "AAP tabs only". */
export function isStandaloneRun(data) {
  const aap = data?.aap && typeof data.aap === 'object' ? data.aap : {};
  const hub = data?.hub && typeof data.hub === 'object' ? data.hub : null;

  if (hub && hub.update_only !== undefined) {
    return aap.standalone_run === true || hub.update_only === true;
  }
  return aap.standalone_run !== undefined
    ? aap.standalone_run === true
    : aap.hub_update_collection_only === true;
}

function keepsDedicatedHubPostgres(data) {
  const options = data?.component_options?.aap;
  return Array.isArray(options) && options.includes('dedicated_hub_postgres');
}

/**
 * The payload as the server runs it. Returns the input untouched (same reference) when the
 * run is not standalone, so callers can use it unconditionally. Idempotent.
 */
export function applyStandaloneRun(data) {
  if (!isStandaloneRun(data)) return data;

  const copy = JSON.parse(JSON.stringify(data || {}));
  const keepHubHarden = keepsDedicatedHubPostgres(copy);
  const hubHardenCfg = copy.component_config?.aap_hub_harden;

  copy.components = [];
  delete copy.component;
  copy.platform = [];
  copy.selected_component_apps = [];
  copy.component_apps = JSON.parse(JSON.stringify(EMPTY_COMPONENT_APPS));
  copy.component_config = {};
  copy.component_options = {};
  if (keepHubHarden) {
    copy.component_options = { aap: ['dedicated_hub_postgres'] };
    if (hubHardenCfg) copy.component_config.aap_hub_harden = hubHardenCfg;
  }

  if (!copy.git || typeof copy.git !== 'object') copy.git = {};
  copy.git.vars_only = false;
  copy.git.auto_push = false;
  return copy;
}

/**
 * Turn "Run AAP tabs only" on or off in the saved form WITHOUT touching anything else.
 *
 * The older form setter also emptied components, component configuration and options and turned
 * Git push off, so unchecking the box could not bring them back. This one only sets the three
 * flags the server reads (see isStandaloneRun). The run itself drops components through
 * applyStandaloneRun on an effective copy, exactly as before, so what executes is unchanged
 * while the saved configuration keeps everything. Pure. Returns a new object.
 */
export function setRunAapTabsOnly(data, value) {
  const copy = JSON.parse(JSON.stringify(data || {}));
  const on = value === true;
  if (!copy.aap || typeof copy.aap !== 'object') copy.aap = {};
  copy.aap.standalone_run = on;
  copy.aap.hub_update_collection_only = on;
  if (!copy.hub || typeof copy.hub !== 'object') copy.hub = {};
  copy.hub.update_only = on;
  return copy;
}

/**
 * Clear the legacy "Run AAP tabs only" flags on a payload that is about to be reviewed or sent as
 * a FOCUSED run (a Quick Action or a wizard run with something left out). Mutates and returns the
 * payload, which must be a private copy (the request builder's clone). Never used on the saved
 * configuration and never for "Run everything saved", where the saved flag still decides.
 *
 * Why: a focused run says what to run. The server resolves that scope and writes the flags that
 * match it into the run copy. A flag saved by an older configuration must not drop components or
 * turn Git push off before the server sees the request.
 */
export function clearSavedStandaloneFlags(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  if (!payload.aap || typeof payload.aap !== 'object') payload.aap = {};
  payload.aap.standalone_run = false;
  payload.aap.hub_update_collection_only = false;
  if (payload.hub && typeof payload.hub === 'object') payload.hub.update_only = false;
  return payload;
}
