/**
 * Wizard UI draft persists focused Quick Action (not secrets).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  persistWizardUiState,
  readWizardUiState,
  initialWizardUiState,
  clearWizardUiState,
  WIZARD_UI_STORAGE_KEY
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

test('persist and restore activeQuickOperation across UI draft', () => {
  globalThis.localStorage = new MemoryStorage();
  clearWizardUiState();
  assert.equal(persistWizardUiState({
    initStep: 'execution',
    visitedInit: ['setup', 'review', 'execution'],
    wizardUnlocked: 6,
    activeQuickOperation: 'install-aap'
  }), true);
  const raw = readWizardUiState();
  assert.equal(raw.activeQuickOperation, 'install-aap');
  assert.equal(raw.initStep, 'execution');
  const initial = initialWizardUiState();
  assert.equal(initial.activeQuickOperation, 'install-aap');
  assert.equal(initial.initStep, 'execution');
  clearWizardUiState();
  assert.equal(globalThis.localStorage.getItem(WIZARD_UI_STORAGE_KEY), null);
});

test('invalid operation ids are dropped from UI draft', () => {
  globalThis.localStorage = new MemoryStorage();
  persistWizardUiState({
    initStep: 'review',
    visitedInit: ['review'],
    wizardUnlocked: 5,
    activeQuickOperation: 'not-a-real-op'
  });
  assert.equal(initialWizardUiState().activeQuickOperation, null);
});
