/**
 * Global Reset Form — clears draft/UI only; never interrupts a running job.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  wizardFormResetBlocked,
  freshWizardNavigationState,
  cloneWizardDefaults
} from '../src/wizardFormReset.mjs';
import {
  clearWizardFormData,
  clearWizardUiState,
  persistWizardFormData,
  persistWizardUiState,
  restoreWizardFormData,
  readWizardUiState
} from '../src/wizardDraftStore.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(join(__dirname, '../src/App.jsx'), 'utf8');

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

describe('wizard form reset policy', () => {
  it('blocks reset while Bootstrap or deploy is running', () => {
    assert.equal(wizardFormResetBlocked({ bootstrapStatus: 'running' }), true);
    assert.equal(wizardFormResetBlocked({ deployStatus: 'running' }), true);
    assert.equal(wizardFormResetBlocked({ bootstrapStatus: 'complete' }), false);
  });

  it('returns Step 1 navigation state', () => {
    assert.deepEqual(freshWizardNavigationState(), {
      initStep: 'setup',
      visitedInit: ['setup'],
      wizardUnlocked: 1
    });
  });

  it('clones defaults without sharing references', () => {
    const defaults = { aap: { enabled: true }, components: ['openshift'] };
    const copy = cloneWizardDefaults(defaults);
    copy.components.push('grafana');
    copy.aap.enabled = false;
    assert.deepEqual(defaults.components, ['openshift']);
    assert.equal(defaults.aap.enabled, true);
  });

  it('clearing draft storage removes form and UI keys', () => {
    withStorage(() => {
      persistWizardFormData({ environment: 'dev', components: ['openshift'] });
      persistWizardUiState({ initStep: 'execution', visitedInit: ['setup', 'execution'], wizardUnlocked: 6 });
      clearWizardFormData();
      clearWizardUiState();
      assert.equal(restoreWizardFormData({ environment: 'prod' }), null);
      assert.equal(readWizardUiState(), null);
    });
  });
});

describe('Reset Form masthead wiring', () => {
  it('places Reset Form before Theme and uses SyncAltIcon + confirm modal', () => {
    assert.match(appSrc, /id="ado-reset-form"/);
    assert.match(appSrc, /SyncAltIcon/);
    assert.match(appSrc, /Reset Form\?/);
    assert.match(appSrc, /confirmResetWizardForm/);
    assert.match(appSrc, /clearWizardFormData/);
    assert.match(appSrc, /clearWizardUiState/);
    const resetIdx = appSrc.indexOf('id="ado-reset-form"');
    const themeIdx = appSrc.indexOf("Switch to light theme");
    assert.ok(resetIdx > 0 && themeIdx > resetIdx, 'Reset Form must appear before Theme in masthead');
    assert.doesNotMatch(appSrc, /Reset Form.*Actions menu|Actions.*Reset Form/);
  });
});
