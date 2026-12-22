/**
 * Restored Quick Action scope question and Step 5 validation gate.
 * App.jsx cannot be imported by node:test, so wiring is checked in source.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runScopeChoiceNeeded } from '../src/runScopeSession.mjs';
import { serverRunScopeFor } from '../src/focusedRun.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');

function rhbkThenOauth() {
  return {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { openshift: ['oauth_rhbk'], rhbk: ['install'] },
    aap: { enabled: true }
  };
}

test('Configure OpenShift with saved RHBK asks what the run covers', () => {
  const data = rhbkThenOauth();
  const choice = runScopeChoiceNeeded({ data, action: 'configure-openshift', runScope: null });
  assert.equal(choice.needed, true);
  assert.ok(choice.unrelated.some((item) => item.id === 'component:rhbk'));
});

test('Install AAP and Install OpenShift never ask the scope question', () => {
  const data = rhbkThenOauth();
  assert.equal(runScopeChoiceNeeded({ data, action: 'install-aap', runScope: null }).needed, false);
  assert.equal(runScopeChoiceNeeded({ data, action: 'install-openshift', runScope: null }).needed, false);
});

test('a missing Configure OpenShift session scope stays focused, not a full Bootstrap', () => {
  const data = rhbkThenOauth();
  assert.deepEqual(serverRunScopeFor(null, { data, action: 'configure-openshift' }), {
    kind: 'focused',
    scope: { mode: 'quick-only', entry: 'configure-openshift' }
  });
});

test('App.jsx asks before save, keeps the current operation across wizard steps, and blocks ready validation when the plan cannot run', () => {
  const save = app.slice(app.indexOf('const saveQuickActionAndContinueToReview = '), app.indexOf('const confirmApplyQuickAction = '));
  assert.match(save, /runScopeChoiceNeeded\(/);
  assert.ok(save.indexOf('runScopeChoiceNeeded(') < save.indexOf('setWizardData('));
  assert.match(app, /Keep editing/);
  assert.match(app, /planExecutable/);
  assert.match(app, /validation-plan-not-executable/);
  assert.match(app, /isInstallConfigureOperation\(activeQuickOperation\)/);
  assert.equal(/Leaving the Review\/Bootstrap pair for a wizard step ends the Quick Action trip/.test(app), false);
  assert.match(app, /if \(quickAction\) return;/);
  assert.match(app, /initStep !== 'review' && initStep !== 'execution'/);
});
