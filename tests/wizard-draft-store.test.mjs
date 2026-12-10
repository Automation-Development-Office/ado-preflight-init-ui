/**
 * Wizard draft persistence — form + workspace independent of Bootstrap runs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WIZARD_DRAFT_STORAGE_KEY,
  WIZARD_UI_STORAGE_KEY,
  persistWizardFormData,
  restoreWizardFormData,
  persistWizardUiState,
  initialWizardFormState,
  initialWizardUiState,
  clearWizardFormData,
  clearWizardUiState
} from '../src/wizardDraftStore.mjs';

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }
}

function withStorage(fn) {
  const previous = globalThis.localStorage;
  const memory = new MemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: memory
  });
  try {
    return fn(memory);
  } finally {
    if (previous === undefined) {
      delete globalThis.localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: previous
      });
    }
  }
}

const defaults = {
  environment: 'prod',
  domain: 'example.com',
  components: [],
  component_apps: { openshift: [] },
  aap: { enabled: true, hostname: 'https://aap.example' }
};

test('defaults alone look like a surviving env/domain but platforms are empty', () => {
  withStorage(() => {
    clearWizardFormData();
    const restored = initialWizardFormState(defaults);
    assert.equal(restored.environment, 'prod');
    assert.equal(restored.domain, 'example.com');
    assert.deepEqual(restored.components, []);
  });
});

test('refresh restores platforms and No-AAP mode from draft', () => {
  withStorage(() => {
    const draft = {
      ...defaults,
      environment: 'dev',
      domain: 'dev.example.com',
      components: ['openshift'],
      component_options: { openshift: ['update_default_ingress'] },
      aap: { ...defaults.aap, enabled: false }
    };
    assert.equal(persistWizardFormData(draft), true);
    const restored = restoreWizardFormData(defaults);
    assert.equal(restored.environment, 'dev');
    assert.equal(restored.domain, 'dev.example.com');
    assert.deepEqual(restored.components, ['openshift']);
    assert.equal(restored.aap.enabled, false);
    assert.ok(localStorage.getItem(WIZARD_DRAFT_STORAGE_KEY));
  });
});

test('restored draft does not get overwritten by empty default components', () => {
  withStorage(() => {
    persistWizardFormData({
      environment: 'dev',
      components: ['openshift', 'rhel'],
      component_apps: { openshift: ['grafana'], rhel: ['rhel'] }
    });
    const restored = restoreWizardFormData(defaults);
    assert.deepEqual(restored.components, ['openshift', 'rhel']);
    assert.deepEqual(restored.component_apps.openshift, ['grafana']);
    // New default keys still fill in.
    assert.equal(restored.domain, 'example.com');
  });
});

test('UI workspace restores Step 6 without Bootstrap status', () => {
  withStorage(() => {
    clearWizardUiState();
    persistWizardUiState({
      initStep: 'execution',
      visitedInit: ['setup', 'path', 'platforms', 'configure', 'review', 'execution'],
      wizardUnlocked: 6
    });
    const ui = initialWizardUiState();
    assert.equal(ui.initStep, 'execution');
    assert.ok(ui.visitedInit.includes('execution'));
    assert.ok(ui.wizardUnlocked >= 6);
    assert.ok(localStorage.getItem(WIZARD_UI_STORAGE_KEY));
  });
});

test('corrupt storage falls back to defaults without throwing', () => {
  withStorage((memory) => {
    memory.setItem(WIZARD_DRAFT_STORAGE_KEY, '{not-json');
    memory.setItem(WIZARD_UI_STORAGE_KEY, '{not-json');
    assert.deepEqual(initialWizardFormState(defaults).components, []);
    assert.equal(initialWizardUiState().initStep, 'setup');
  });
});
