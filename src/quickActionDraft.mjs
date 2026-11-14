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

const PROTECTED_PREFIXES = [
  'aap.enabled',
  'pre_installs.install_aap',
  'pre_installs.openshift_agent_enabled',
  'pre_installs.openshift_agent_flag',
  'components',
  'component'
];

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

export function applyQuickDraft(wizard, draft) {
  const copy = JSON.parse(JSON.stringify(wizard || {}));
  const diff = diffQuickDraft(wizard, draft);
  diff.changes.forEach(change => {
    if (isProtectedQuickPath(change.path)) return;
    if (change.kind === 'removed') deletePath(copy, change.path);
    else setPath(copy, change.path, change.value);
  });
  return copy;
}
