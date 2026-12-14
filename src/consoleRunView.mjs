/**
 * Which Bootstrap run the Step 6 console is showing: the CURRENT draft, or an EARLIER run.
 * Pure: no I/O, no React, no storage. Text and flags only, never a token, payload or log text.
 *
 * Why this exists. The console held one run state (status, result, logs, generated playbook plan,
 * command preview). It used to describe the form that was last run. After the form changed (an
 * operation switch, an imported JSON file) Step 6 mixed the two: the new draft's Planned Automation
 * sat beside the old run's "Complete", its run id, its command preview and a disabled
 * "Run Selected Playbooks". The old run was presented as the new draft's execution state.
 *
 * Rules kept here:
 *   - A run that is still running is never hidden. It keeps its progress and its Run block.
 *   - A finished run describes the draft only while the draft is the configuration it ran. Once the
 *     form differs from it, or the user imported another file, it is history.
 *   - History is a view the user opens on purpose ("View previous run"). The default is the draft.
 *   - Nothing is deleted. The run, its logs and its fingerprint stay where they are (and the
 *     server's Run History holds every run). Only what the console treats as "current" changes.
 *   - Importing JSON is a new-configuration boundary. It detaches the runs that existed at that
 *     moment, even if the imported file would fingerprint the same.
 *   - Any edit of the draft after a run is a change of configuration, not only an edit of the few
 *     fields the run fingerprint covers (see draftSections). The earlier run becomes history.
 *   - What the user opened on purpose stays open until the draft's content changes. A control that
 *     rewrites the draft without changing its meaning (the verbosity selector) does not close it.
 */

import { displayName } from './displayNames.mjs';

export const RUN_VIEW = Object.freeze({
  current: 'current',
  newRun: 'new-run',
  history: 'history',
  running: 'running'
});

export const TERMINAL_RUN_STATUSES = Object.freeze(['complete', 'failed', 'interrupted']);

const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

/** The run's status as the console sees it: the UI status, or the submitted result's when idle. */
export function effectiveRunStatus({ bootstrapStatus = 'idle', lastBootstrapResult = null } = {}) {
  const ui = text(bootstrapStatus) || 'idle';
  if (ui !== 'idle') return ui;
  const submitted = text(lastBootstrapResult && typeof lastBootstrapResult === 'object' ? lastBootstrapResult.status : '');
  return ['running', ...TERMINAL_RUN_STATUSES].includes(submitted) ? submitted : 'idle';
}

export function runIdOf({ lastBootstrapResult = null, bootstrapRunMeta = null } = {}) {
  return text(lastBootstrapResult?.runId) || text(bootstrapRunMeta?.runId);
}

/**
 * Has the user left this run behind (imported another configuration)?
 * `detachUnknown` covers the case where no run id was known at the import (a run the page has not
 * fetched yet): the first run the console adopts that this session did not start is detached.
 */
export function runIsDetached({ runId = '', detachedRunIds = [], detachUnknown = false } = {}) {
  const id = text(runId);
  if (id && list(detachedRunIds).includes(id)) return true;
  return detachUnknown === true;
}

/**
 * State at a new-configuration boundary (a successful JSON import).
 * @returns {{ detachedRunIds: string[], detachUnknown: boolean }}
 */
export function detachRunsAtBoundary({ detachedRunIds = [], knownRunIds = [] } = {}) {
  const known = list(knownRunIds).map(text).filter(Boolean);
  return {
    detachedRunIds: [...new Set([...list(detachedRunIds), ...known])],
    // No run id yet: whatever finished run is adopted next is not this configuration's.
    detachUnknown: known.length === 0
  };
}

/**
 * @returns {{
 *   mode: 'current'|'new-run'|'history'|'running',
 *   runId: string,
 *   status: string,
 *   earlierConfiguration: boolean,
 *   reason: string
 * }}
 */
export function resolveRunView({
  bootstrapStatus = 'idle',
  lastBootstrapResult = null,
  bootstrapRunMeta = null,
  configStale = false,
  draftEdited = false,
  detachedRunIds = [],
  detachUnknown = false,
  viewingPrior = false
} = {}) {
  const status = effectiveRunStatus({ bootstrapStatus, lastBootstrapResult });
  const runId = runIdOf({ lastBootstrapResult, bootstrapRunMeta });
  const detached = runIsDetached({ runId, detachedRunIds, detachUnknown });
  const earlierConfiguration = configStale === true || draftEdited === true || detached;

  if (status === 'running') {
    // Never hidden: it is executing. While the same run is active, discovery /
    // readiness form mutations must not flip "earlier configuration" — that
    // label is for configStale or a detached run identity only.
    const earlierWhileRunning = configStale === true || detached;
    return {
      mode: RUN_VIEW.running,
      runId,
      status,
      earlierConfiguration: earlierWhileRunning,
      reason: earlierWhileRunning ? 'running-earlier-configuration' : 'running'
    };
  }
  if (!TERMINAL_RUN_STATUSES.includes(status)) {
    return { mode: RUN_VIEW.current, runId, status, earlierConfiguration: false, reason: 'no-run' };
  }
  if (!earlierConfiguration) {
    return { mode: RUN_VIEW.current, runId, status, earlierConfiguration: false, reason: 'run-matches-draft' };
  }
  const reason = detached ? 'imported-configuration' : (configStale === true ? 'draft-changed' : 'draft-edited');
  return {
    mode: viewingPrior === true ? RUN_VIEW.history : RUN_VIEW.newRun,
    runId,
    status,
    earlierConfiguration: true,
    reason
  };
}

/** True when the console must not describe the draft with that run's state. */
export function priorRunHidden(view) {
  return view?.mode === RUN_VIEW.newRun;
}

/* ------------------------------------------------- what the draft says */

/**
 * Parts of the draft that are console run controls, not configuration. Changing one is not a new
 * configuration: it neither retires the run on screen nor closes "View previous run".
 */
export const DRAFT_IGNORED_PATHS = Object.freeze(['ansible.verbosity']);

// Keys whose values are credentials. Their values are hashed into the section digest and never
// stored, shown or sent: the digest only has to change when the value does.
const SECRET_KEY = /(pass(word|phrase)?|token|secret|private|credential|api_?key|_key|key_pem)$/i;

const SECTION_LABELS = Object.freeze({
  environment: 'Environment',
  domain: 'Domain',
  deployment_mode: 'Deployment mode',
  components: 'Platforms',
  component_apps: 'Selected apps',
  component_options: 'Selected options',
  component_config: 'Component settings',
  aap: 'AAP settings',
  git: 'Git settings',
  openshift: 'OpenShift settings',
  ansible: 'Ansible settings',
  pre_installs: 'Pre-install options',
  hub: 'Hub settings'
});

/** A fast, non-cryptographic 53-bit hash (cyrb53). Enough to notice a change; reveals nothing. */
function hashText(value, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

function canonical(value, path) {
  if (DRAFT_IGNORED_PATHS.includes(path)) return undefined;
  if (Array.isArray(value)) return value.map((item) => canonical(item, path) ?? null);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).sort().forEach((key) => {
      const child = value[key];
      const childPath = path ? `${path}.${key}` : key;
      if (child === undefined || typeof child === 'function') return;
      if (SECRET_KEY.test(key) && typeof child === 'string') {
        out[key] = child ? `secret:${hashText(child, 7)}` : '';
        return;
      }
      const next = canonical(child, childPath);
      if (next !== undefined) out[key] = next;
    });
    return out;
  }
  return value;
}

/**
 * One digest per top-level part of the draft, so the notice can say WHICH part changed without
 * saying what it changed to. No value is kept: only hashes.
 * @returns {Record<string, string>}
 */
export function draftSections(data = {}) {
  const source = data && typeof data === 'object' ? data : {};
  const sections = {};
  Object.keys(source).sort().forEach((key) => {
    const value = canonical(source[key], key);
    if (value === undefined) return;
    sections[key] = hashText(JSON.stringify(value));
  });
  return sections;
}

/** One digest for the whole draft: it changes when any section does. */
export function draftDigest(sections = {}) {
  return hashText(JSON.stringify(sections && typeof sections === 'object' ? sections : {}));
}

/**
 * The top-level parts of the draft that differ from the draft a run started with. Empty when the
 * run's draft is unknown (a run adopted from the server after a reload): nothing is guessed.
 */
export function draftEditedSections(runSections, nowSections) {
  if (!runSections || typeof runSections !== 'object' || !Object.keys(runSections).length) return [];
  const now = nowSections && typeof nowSections === 'object' ? nowSections : {};
  const keys = new Set([...Object.keys(runSections), ...Object.keys(now)]);
  return [...keys].filter((key) => runSections[key] !== now[key]).sort();
}

/** "View changes" lines for the parts that changed. Names only; values are never shown. */
export function draftEditChanges(editedSections = []) {
  return list(editedSections).map((key) => ({
    key: `draft:${key}`,
    label: SECTION_LABELS[key] || key.replace(/_/g, ' '),
    text: 'changed since the run started (values are not shown here)'
  }));
}

/* ------------------------------------------------------------------ text */

const STATUS_LABEL = Object.freeze({
  complete: 'Completed',
  failed: 'Failed',
  interrupted: 'Cancelled',
  running: 'Running'
});

/** The operation in words, from a run fingerprint or a payload. Never a JSON object. */
export function operationWords(source = {}) {
  const options = source?.component_options && typeof source.component_options === 'object'
    ? Object.values(source.component_options).flatMap(list)
    : [];
  const apps = source?.component_apps && typeof source.component_apps === 'object'
    ? Object.values(source.component_apps).flatMap(list)
    : [];
  const ids = [...new Set([...options, ...apps])];
  if (ids.length) return ids.map((id) => displayName(id)).join(' + ');
  const components = list(source?.components).filter((id) => id !== 'all');
  if (components.length) return components.map((id) => displayName(id)).join(' + ');
  return '';
}

/**
 * Compact "previous run versus current draft" for the default Step 6 message.
 * `currentOperation` is the label Step 6 already shows for the draft (preferred when present).
 */
export function describeRunComparison({ runFingerprint = null, runStatus = '', formData = {}, currentOperation = '' } = {}) {
  const fp = runFingerprint && typeof runFingerprint === 'object' ? runFingerprint : {};
  const form = formData && typeof formData === 'object' ? formData : {};
  return {
    previous: {
      environment: text(fp.environment) || 'Earlier configuration',
      operation: operationWords(fp) || 'Earlier operation',
      status: STATUS_LABEL[text(runStatus)] || 'Finished'
    },
    current: {
      environment: text(form.environment) || 'Current draft',
      operation: text(currentOperation) || operationWords(form) || 'Selected operation',
      status: 'Not run'
    }
  };
}

const CHANGE_LABELS = Object.freeze({
  components: 'Platforms',
  component_apps: 'Selected apps',
  component_options: 'Selected options'
});

function plainValue(key, value) {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === '' || value === null || value === undefined) return '(empty)';
  if (key.endsWith('_set')) return value ? 'set' : 'not set';
  return String(value);
}

function flattenIds(value) {
  if (Array.isArray(value)) return value.filter(Boolean).map(String);
  if (value && typeof value === 'object') return Object.values(value).flatMap(flattenIds);
  return [];
}

/**
 * The optional "View changes" list. Lists and maps become "Added / Removed" in plain names, never
 * raw JSON. Secrets are never in a fingerprint (presence flags only).
 * @param {Array<{ key: string, label: string, was: any, now: any, wasValue?: any, nowValue?: any }>} changes
 */
export function readableChanges(changes = []) {
  return list(changes).map((change) => {
    const key = text(change.key);
    if (key in CHANGE_LABELS) {
      const was = new Set(flattenIds(change.wasValue ?? change.was));
      const now = new Set(flattenIds(change.nowValue ?? change.now));
      const added = [...now].filter((id) => !was.has(id)).map((id) => displayName(id));
      const removed = [...was].filter((id) => !now.has(id)).map((id) => displayName(id));
      if (!added.length && !removed.length) return null;
      const parts = [];
      if (added.length) parts.push(`added ${added.join(', ')}`);
      if (removed.length) parts.push(`removed ${removed.join(', ')}`);
      return { key, label: CHANGE_LABELS[key], text: parts.join('; ') };
    }
    return {
      key,
      label: text(change.label) || key,
      text: `was ${plainValue(key, change.wasValue ?? change.was)}, now ${plainValue(key, change.nowValue ?? change.now)}`
    };
  }).filter(Boolean);
}
