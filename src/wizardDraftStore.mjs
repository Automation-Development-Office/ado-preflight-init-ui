/**
 * Browser-local wizard draft persistence (form + workspace step).
 *
 * Independent of Bootstrap execution state (/api/bootstrap/*, /workspace/runs,
 * Run History). Refresh restores the form; it must never re-run Bootstrap.
 *
 * Environment/domain appearing after a cold start without a draft are the
 * App defaults (empty environment-agnostic form) — not proof that persistence worked.
 */

export const WIZARD_DRAFT_STORAGE_KEY = 'ado-preflight-init-wizard-draft-v1';
export const WIZARD_UI_STORAGE_KEY = 'ado-preflight-init-wizard-ui-v1';
export const WIZARD_DRAFT_VERSION = 1;

const INIT_STEPS = new Set([
  'setup',
  'path',
  'platforms',
  'configure',
  'review',
  'execution'
]);

function canUseStorage() {
  return typeof localStorage !== 'undefined';
}

function deepMerge(baseValue, incomingValue) {
  if (incomingValue === undefined) {
    return Array.isArray(baseValue) ? [...baseValue] : baseValue;
  }
  if (Array.isArray(incomingValue)) {
    return [...incomingValue];
  }
  if (
    incomingValue
    && typeof incomingValue === 'object'
    && baseValue
    && typeof baseValue === 'object'
    && !Array.isArray(baseValue)
  ) {
    const merged = { ...baseValue };
    Object.entries(incomingValue).forEach(([key, value]) => {
      merged[key] = deepMerge(baseValue[key], value);
    });
    return merged;
  }
  return incomingValue;
}

/**
 * Read raw draft envelope from localStorage (null if missing/corrupt).
 */
export function readWizardDraftEnvelope() {
  if (!canUseStorage()) return null;
  try {
    const raw = localStorage.getItem(WIZARD_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.data !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Merge a saved draft under defaults so new schema keys appear without wiping user values.
 */
export function restoreWizardFormData(defaults) {
  const envelope = readWizardDraftEnvelope();
  if (!envelope?.data) return null;
  return deepMerge(defaults || {}, envelope.data);
}

/**
 * Persist form configuration only (not Bootstrap run status/logs).
 */
export function persistWizardFormData(data) {
  if (!canUseStorage() || !data || typeof data !== 'object') return false;
  try {
    const envelope = {
      version: WIZARD_DRAFT_VERSION,
      savedAt: Date.now(),
      data
    };
    localStorage.setItem(WIZARD_DRAFT_STORAGE_KEY, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function clearWizardFormData() {
  if (!canUseStorage()) return;
  try {
    localStorage.removeItem(WIZARD_DRAFT_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function readWizardUiState() {
  if (!canUseStorage()) return null;
  try {
    const raw = localStorage.getItem(WIZARD_UI_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Persist wizard workspace (step, unlock, visited). Not Bootstrap execution.
 */
const QUICK_OPS = new Set([
  'install-aap',
  'install-openshift',
  'configure-aap',
  'configure-openshift'
]);

/**
 * Persist wizard workspace (step, unlock, visited, focused Quick Action).
 * Not Bootstrap execution. Does not store secrets.
 */
export function persistWizardUiState(ui = {}) {
  if (!canUseStorage()) return false;
  try {
    const initStep = INIT_STEPS.has(ui.initStep) ? ui.initStep : 'setup';
    const visited = Array.isArray(ui.visitedInit)
      ? ui.visitedInit.filter((step) => INIT_STEPS.has(step))
      : ['setup'];
    if (!visited.includes(initStep)) visited.push(initStep);
    const wizardUnlocked = Math.max(1, Number(ui.wizardUnlocked) || 1);
    const activeQuickOperation = QUICK_OPS.has(ui.activeQuickOperation)
      ? ui.activeQuickOperation
      : null;
    const envelope = {
      version: WIZARD_DRAFT_VERSION,
      savedAt: Date.now(),
      initStep,
      visitedInit: [...new Set(visited)],
      wizardUnlocked,
      activeQuickOperation
    };
    localStorage.setItem(WIZARD_UI_STORAGE_KEY, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function clearWizardUiState() {
  if (!canUseStorage()) return;
  try {
    localStorage.removeItem(WIZARD_UI_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Initial React state helpers — sync read so first paint is restored, not defaults.
 */
export function initialWizardFormState(defaults) {
  return restoreWizardFormData(defaults) || defaults;
}

export function initialWizardUiState() {
  const ui = readWizardUiState();
  if (!ui) {
    return {
      initStep: 'setup',
      visitedInit: ['setup'],
      wizardUnlocked: 1,
      activeQuickOperation: null
    };
  }
  const initStep = INIT_STEPS.has(ui.initStep) ? ui.initStep : 'setup';
  const visitedInit = Array.isArray(ui.visitedInit) && ui.visitedInit.length
    ? ui.visitedInit.filter((step) => INIT_STEPS.has(step))
    : ['setup'];
  if (!visitedInit.includes(initStep)) visitedInit.push(initStep);
  // Unlock enough steps to show the restored workspace (execution = 6).
  const stepRank = {
    setup: 1,
    path: 2,
    platforms: 3,
    configure: 4,
    review: 5,
    execution: 6
  };
  const needed = stepRank[initStep] || 1;
  const wizardUnlocked = Math.max(needed, Number(ui.wizardUnlocked) || 1);
  const activeQuickOperation = QUICK_OPS.has(ui.activeQuickOperation)
    ? ui.activeQuickOperation
    : null;
  return { initStep, visitedInit, wizardUnlocked, activeQuickOperation };
}
