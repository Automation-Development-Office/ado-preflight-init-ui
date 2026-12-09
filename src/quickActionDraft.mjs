// Quick Action drafts stay off the wizard until Save Configuration.
// AAP mode, install flags, and platform checkboxes are never copied.

/**
 * Live form for export / payload while Install/Configure draft may be open.
 * Edits in a quick-action workspace live on quickDraft — never export stale wizardData.
 */
export function resolveLiveFormSource({ quickAction, quickDraft, wizardData } = {}) {
  if (quickAction && quickDraft != null) return quickDraft;
  return wizardData;
}

// Paths a Quick Action draft never writes to the saved configuration. The first group is run
// mode; the second is the Step 4 platform/component selection (Step 4 stays authoritative).
const PROTECTED_PREFIXES = [
  'aap.enabled',
  'pre_installs.install_aap',
  'pre_installs.openshift_agent_enabled',
  'pre_installs.openshift_agent_flag',
  'components',
  'component',
  'platform',
  'selected_component_apps'
];

// Step 4 platform groups. `component_apps.<group>` and `component_options.<group>` are the
// selection. `component_options.aap` is AAP configuration (Configure AAP / Install AAP own it)
// and is not a Step 4 selection.
const SELECTION_GROUPS = ['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'];
const SELECTION_ROOTS = ['component_apps', 'component_options'];

/**
 * Is this path part of the Step 4 selection that a Quick Action may only change with the user's
 * explicit consent? (`components`, `component`, `platform`, `selected_component_apps` are never
 * written at all: see PROTECTED_PREFIXES.)
 */
export function isSelectionPath(path) {
  const parts = String(path || '').split('.');
  if (!SELECTION_ROOTS.includes(parts[0])) return false;
  if (parts.length === 1) return true; // the whole object
  return SELECTION_GROUPS.includes(parts[1]);
}

const SECRET_PATH = /password|token|secret|private_key|pull_secret|api_key|oauth|kubeconfig|manifest_content|_base64$/i;

function isEmptyOrRedactedSecret(value) {
  if (value == null) return true;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return !text || text === '[redacted]' || text === '***' || text === '(set)';
}

export function isProtectedQuickPath(path) {
  return PROTECTED_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}.`));
}

function isLeafContainer(value) {
  return value !== null && typeof value === 'object';
}

function leaves(value, prefix, out) {
  if (Array.isArray(value)) {
    if (prefix) out.set(prefix, value);
    return;
  }
  if (isLeafContainer(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      if (prefix) out.set(prefix, value);
      return;
    }
    entries.forEach(([key, child]) => {
      leaves(child, prefix ? `${prefix}.${key}` : key, out);
    });
    return;
  }
  if (prefix) out.set(prefix, value);
}

function sameValue(left, right) {
  if (Object.is(left, right)) return true;
  if (isLeafContainer(left) || isLeafContainer(right)) {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return false;
}

function preview(value) {
  if (value === undefined) return '(empty)';
  if (value === null) return '(empty)';
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return '(empty)';
    return text.length > 80 ? `${text.slice(0, 77)}...` : text;
  }
  if (typeof value === 'object') return Array.isArray(value) ? `${value.length} items` : 'updated';
  return String(value);
}

function displayChange(path, before, after) {
  if (SECRET_PATH.test(path)) return 'secret updated';
  return `${preview(before)} → ${preview(after)}`;
}

export function diffQuickDraft(wizard, draft) {
  const left = new Map();
  const right = new Map();
  leaves(wizard || {}, '', left);
  leaves(draft || {}, '', right);
  const paths = [...new Set([...left.keys(), ...right.keys()])].sort();
  const changes = [];
  const held = [];
  paths.forEach(path => {
    const before = left.has(path) ? left.get(path) : undefined;
    const after = right.has(path) ? right.get(path) : undefined;
    if (sameValue(before, after)) return;
    if (isProtectedQuickPath(path)) {
      held.push({ path, display: displayChange(path, before, after) });
      return;
    }
    // Never wipe a live secret with an empty/redacted draft value.
    if (SECRET_PATH.test(path) && isEmptyOrRedactedSecret(after) && !isEmptyOrRedactedSecret(before)) {
      held.push({ path, display: 'kept existing secret' });
      return;
    }
    let kind = 'changed';
    if (!left.has(path)) kind = 'added';
    else if (!right.has(path)) kind = 'removed';
    changes.push({
      path,
      kind,
      value: after,
      display: displayChange(path, before, after)
    });
  });
  return { changes, held };
}

function setPath(target, path, value) {
  const keys = path.split('.');
  let obj = target;
  keys.slice(0, -1).forEach(key => {
    if (!obj[key] || typeof obj[key] !== 'object') obj[key] = {};
    obj = obj[key];
  });
  obj[keys[keys.length - 1]] = value;
}

function deletePath(target, path) {
  const keys = path.split('.');
  let obj = target;
  for (let index = 0; index < keys.length - 1; index += 1) {
    if (!obj || typeof obj !== 'object') return;
    obj = obj[keys[index]];
  }
  if (obj && typeof obj === 'object') delete obj[keys[keys.length - 1]];
}

/** Items of the Step 4 selection (apps and options per platform group) as "group/id". */
function selectionItems(source) {
  const items = new Map();
  SELECTION_GROUPS.forEach(group => {
    const apps = Array.isArray(source?.component_apps?.[group]) ? source.component_apps[group] : [];
    const options = Array.isArray(source?.component_options?.[group]) ? source.component_options[group] : [];
    apps.filter(Boolean).forEach(id => items.set(`app:${group}/${id}`, { kind: 'app', group, id: String(id) }));
    options.filter(Boolean).forEach(id => items.set(`option:${group}/${id}`, { kind: 'option', group, id: String(id) }));
  });
  return items;
}

/**
 * What a draft would change in the Step 4 selection if it were applied with `selection: 'apply'`.
 * Identifiers only (no values). Empty when the draft leaves the selection alone.
 *
 * @returns {{kind: 'app'|'option', group: string, id: string, change: 'added'|'removed'}[]}
 */
export function selectionChanges(wizard, draft, { base = null } = {}) {
  const current = selectionItems(wizard);
  const after = selectionItems(draft);
  const out = [];
  if (!base) {
    // No baseline: the draft is compared with the wizard directly.
    const before = current;
    after.forEach((item, key) => { if (!before.has(key)) out.push({ ...item, change: 'added' }); });
    before.forEach((item, key) => { if (!after.has(key)) out.push({ ...item, change: 'removed' }); });
  } else {
    // Three-way: only what the user edited (base -> draft) counts. Something that changed in the
    // wizard since the draft was opened is not the user's edit and is never undone by this save.
    const origin = selectionItems(base);
    const edited = new Map();
    after.forEach((item, key) => { if (!origin.has(key)) edited.set(key, { ...item, change: 'added' }); });
    origin.forEach((item, key) => { if (!after.has(key)) edited.set(key, { ...item, change: 'removed' }); });
    edited.forEach((item, key) => {
      const nowSelected = current.has(key);
      // Already in the state the user asked for (someone else got there first): nothing to apply,
      // and nothing is overwritten, because an edit only ever moves an item toward the user's
      // choice. An item the user did not touch is never in this list.
      if (item.change === 'added' && nowSelected) return;
      if (item.change === 'removed' && !nowSelected) return;
      out.push(item);
    });
  }
  return out.sort((a, b) => `${a.group}/${a.id}${a.change}`.localeCompare(`${b.group}/${b.id}${b.change}`));
}

/** Stable key list for a set of selection changes (used to detect that the question went stale). */
export function selectionChangesKey(changes) {
  return (Array.isArray(changes) ? changes : [])
    .map(c => `${c.change}:${c.kind}:${c.group}/${c.id}`)
    .sort()
    .join('|');
}

/**
 * Apply the listed selection changes to a copy of `wizard`, and nothing else. Each change adds or
 * removes ONE item from the group's current list, so items selected in the meantime stay.
 */
function applySelectionDelta(copy, changes) {
  changes.forEach(({ kind, group, id, change }) => {
    if (!SELECTION_GROUPS.includes(group)) return;
    const root = kind === 'app' ? 'component_apps' : 'component_options';
    if (!copy[root] || typeof copy[root] !== 'object') copy[root] = {};
    const current = Array.isArray(copy[root][group]) ? [...copy[root][group]] : [];
    if (change === 'added' && !current.includes(id)) current.push(id);
    if (change === 'removed') {
      copy[root][group] = current.filter(item => item !== id);
      return;
    }
    copy[root][group] = current;
  });
}

/**
 * Text for the non-blocking confirmation after a Quick Action save. `changes` is what the save
 * applied to Step 4 (see `selectionChanges`). Nothing here names a value, only a count.
 */
export function selectionSyncMessage(changes) {
  const count = Array.isArray(changes) ? changes.length : 0;
  if (count === 0) return 'Configuration saved.';
  return `Configuration saved \u00b7 ${count} component selection${count === 1 ? '' : 's'} updated.`;
}

/**
 * Undo ONLY the selection changes a save applied, on top of the current wizard data. Each item is
 * put back one at a time, and only while it is still in the state the save left it in: an item the
 * user changed in Step 4 since is not touched. Configuration and every other selection stay.
 *
 * @returns {{ data: object, reverted: object[], skipped: object[] }}
 */
export function revertSelectionChanges(wizard, changes) {
  const copy = JSON.parse(JSON.stringify(wizard || {}));
  const current = selectionItems(copy);
  const reverted = [];
  const skipped = [];
  const inverse = [];
  (Array.isArray(changes) ? changes : []).forEach((change) => {
    const key = `${change.kind}:${change.group}/${change.id}`;
    const present = current.has(key);
    const stillAsSaved = change.change === 'added' ? present : !present;
    if (!stillAsSaved) {
      skipped.push(change);
      return;
    }
    reverted.push(change);
    inverse.push({ ...change, change: change.change === 'added' ? 'removed' : 'added' });
  });
  applySelectionDelta(copy, inverse);
  return { data: copy, reverted, skipped };
}

/**
 * Apply a Quick Action draft to the saved configuration.
 *
 * The Step 4 selection is never changed as a side effect. `selection: 'hold'` (default) keeps
 * `component_apps` / `component_options` for the platform groups exactly as saved, whatever the
 * draft holds ("Save configuration only"). `selection: 'apply'` changes ONLY the items named by
 * `selectionChanges(wizard, draft)`, one add or remove at a time on top of the current saved
 * lists, so a newer selection is never overwritten ("Apply selection changes"). Callers use it
 * only after the user was shown exactly that list and agreed. `components`, `component`,
 * `platform` and `selected_component_apps` are never applied. Configuration (`component_config`,
 * `aap`, ...) is applied as before.
 */
export function applyQuickDraft(wizard, draft, { selection = 'hold', base = null } = {}) {
  const copy = JSON.parse(JSON.stringify(wizard || {}));
  const diff = diffQuickDraft(wizard, draft);
  diff.changes.forEach(change => {
    if (isProtectedQuickPath(change.path)) return;
    if (isSelectionPath(change.path)) return;
    if (change.kind === 'removed') deletePath(copy, change.path);
    else setPath(copy, change.path, change.value);
  });
  if (selection === 'apply') applySelectionDelta(copy, selectionChanges(wizard, draft, { base }));
  return copy;
}

/** Set (or, for `undefined`, delete) one dotted path on a draft. */
export function setQuickDraftPath(target, path, value) {
  if (value === undefined) deletePath(target, path);
  else setPath(target, path, value);
}

function readPath(source, path) {
  let obj = source;
  for (const key of String(path).split('.')) {
    if (obj === null || typeof obj !== 'object') return undefined;
    obj = obj[key];
  }
  return obj;
}

/**
 * Re-apply what the user typed in an earlier visit to a Quick Action onto a fresh draft, and say
 * which edits could not be re-applied safely.
 *
 * `stash.base` is the draft as it was first built, `stash.draft` is what it had become when the
 * user left. Only the fields the user actually edited are considered. For each one:
 *
 * - the fresh draft still has the value the user started from: the edit is re-applied;
 * - the fresh draft already has the user's value: nothing to do;
 * - the fresh draft has a different value (the saved configuration changed in the meantime):
 *   CONFLICT. The saved value is kept, nothing is overwritten either way, and the conflict is
 *   returned so the UI can ask. Credentials get the same treatment.
 *
 * Protected paths are never carried over, like Save. Pure. Memory only: callers must not persist a
 * stash or the conflict values, they can hold secrets the user just typed.
 *
 * @returns {{draft: object, conflicts: {path: string, secret: boolean, mine: *, saved: *, mineDisplay: string, savedDisplay: string}[]}}
 */
export function rebaseQuickDraftWithConflicts(freshDraft, stash) {
  const copy = JSON.parse(JSON.stringify(freshDraft || {}));
  const conflicts = [];
  if (!stash || !stash.base || !stash.draft) return { draft: copy, conflicts };
  const diff = diffQuickDraft(stash.base, stash.draft);
  diff.changes.forEach(change => {
    if (isProtectedQuickPath(change.path)) return;
    const mine = change.kind === 'removed' ? undefined : change.value;
    const started = readPath(stash.base, change.path);
    const current = readPath(copy, change.path);
    if (sameValue(current, mine)) return;
    if (!sameValue(current, started)) {
      const secret = SECRET_PATH.test(change.path);
      conflicts.push({
        path: change.path,
        secret,
        mine,
        saved: current,
        mineDisplay: secret ? '(hidden)' : preview(mine),
        savedDisplay: secret ? '(hidden)' : preview(current)
      });
      return;
    }
    setQuickDraftPath(copy, change.path, mine);
  });
  return { draft: copy, conflicts };
}

/** Draft only, for callers that do not need the conflicts. */
export function rebaseQuickDraft(freshDraft, stash) {
  return rebaseQuickDraftWithConflicts(freshDraft, stash).draft;
}
