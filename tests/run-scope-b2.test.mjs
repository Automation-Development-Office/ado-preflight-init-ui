/**
 * Phase B2: Quick Action navigation, run-scope choice, Step 5 preview, execution safety.
 *
 * Pure modules are exercised directly. App.jsx cannot be imported by node:test, so its wiring is
 * checked with static source assertions (same approach as the other *-ui.test.mjs files).
 *
 * No network, no cluster, no Ansible, no server start.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRunPlan } from '../src/runPlan.mjs';
import {
  RUN_SCOPE_MODES,
  SCOPE_CHOICE_ACTIONS,
  createRunScope,
  isRunScopeCurrent,
  resolvePreviewPlan,
  resolverEntryFor,
  runScopeChoiceNeeded,
  scopedExecutionGate,
  selectionSignature
} from '../src/runScopeSession.mjs';
import {
  captureReviewOrigin,
  isReturnToOrigin,
  mapEditTarget,
  previousFromReview
} from '../src/runPlanNavigation.mjs';
import { buildRunPlanPreview } from '../src/runPlanView.mjs';
import { applyQuickDraft, diffQuickDraft, rebaseQuickDraft } from '../src/quickActionDraft.mjs';
import { persistWizardUiState } from '../src/wizardDraftStore.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
/** Source without // comments and block comments, so prose cannot trip a code assertion. */
const code = (rel) => read(rel)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .map((line) => line.replace(/^\s*\/\/.*$/, ''))
  .join('\n');

const GALAXY_TOKEN = 'CANARY-galaxy-token-7f3a';
const ADMIN_PASSWORD = 'CANARY-admin-pw-91bc';
const VAULT_PASSWORD = 'CANARY-vault-pw-22de';
const OCP_TOKEN = 'CANARY-ocp-token-5a60';
const GIT_TOKEN = 'CANARY-git-token-b3c4';
const CANARIES = [GALAXY_TOKEN, ADMIN_PASSWORD, VAULT_PASSWORD, OCP_TOKEN, GIT_TOKEN];

function form({ components = true, galaxyToken = GALAXY_TOKEN } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: true,
      galaxy_hub_token: galaxyToken,
      galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: OCP_TOKEN },
    git: { auto_push: true, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: components ? ['provision'] : [],
    component_apps: {
      provision: components ? ['openshift_virt'] : [],
      openshift: [], rhel: [], patching: [], aws: [], satellite: []
    },
    component_options: {},
    component_config: components ? { openshift_virt: { vm_name: 'web-01' } } : {}
  };
}

const clone = (value) => JSON.parse(JSON.stringify(value));
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

// ---------------------------------------------------------------------------------------
// Scope choice: when it is asked, and when it is not
// ---------------------------------------------------------------------------------------

test('asks only when the Quick Action has selected components it does not own', () => {
  const data = form();
  const choice = runScopeChoiceNeeded({ data, action: 'configure-aap', runScope: null });
  assert.equal(choice.needed, true);
  assert.deepEqual(choice.unrelated.map((u) => u.id), ['component:openshift_virt']);
});

test('does not ask when no unrelated component is selected', () => {
  const choice = runScopeChoiceNeeded({ data: form({ components: false }), action: 'configure-aap', runScope: null });
  assert.equal(choice.needed, false);
  assert.equal(choice.reason, 'no-unrelated-components');
});

test('does not ask for actions without a scope choice (Install AAP, OpenShift install)', () => {
  assert.equal(SCOPE_CHOICE_ACTIONS.includes('install-aap'), false);
  assert.equal(runScopeChoiceNeeded({ data: form(), action: 'install-aap', runScope: null }).needed, false);
  assert.equal(runScopeChoiceNeeded({ data: form(), action: 'install-openshift', runScope: null }).needed, false);
  assert.equal(runScopeChoiceNeeded({ data: form(), action: null, runScope: null }).needed, false);
});

test('does not ask again once answered for the same selection, asks again when the selection changes', () => {
  const data = form();
  const scope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  assert.equal(runScopeChoiceNeeded({ data, action: 'configure-aap', runScope: scope }).needed, false);

  const changed = form();
  changed.components = ['provision', 'rhel'];
  changed.component_apps.rhel = ['rhel_register'];
  const again = runScopeChoiceNeeded({ data: changed, action: 'configure-aap', runScope: scope });
  assert.equal(again.needed, true, 'a different selection needs a new answer');
  assert.equal(isRunScopeCurrent(scope, { data: changed, action: 'configure-aap' }), false);
});

test('an answer for one Quick Action is never applied to another', () => {
  const data = form();
  const scope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  assert.equal(isRunScopeCurrent(scope, { data, action: 'configure-openshift' }), false);
  assert.equal(runScopeChoiceNeeded({ data, action: 'configure-openshift', runScope: scope }).needed, true);
});

test('choosing a scope never changes the Step 4 selection or any saved value', () => {
  const data = deepFreeze(form());
  const before = JSON.stringify(data);
  RUN_SCOPE_MODES.forEach((mode) => {
    const scope = createRunScope({ action: 'configure-aap', mode, data });
    resolvePreviewPlan({ data, runScope: scope, action: 'configure-aap' });
    runScopeChoiceNeeded({ data, action: 'configure-aap', runScope: scope });
  });
  assert.equal(JSON.stringify(data), before);
  assert.deepEqual(data.component_apps.provision, ['openshift_virt'], 'VM selection unchanged');
});

test('the scope object holds identifiers only: no value, no secret, no fingerprint', () => {
  const scope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data: form() });
  assert.deepEqual(Object.keys(scope).sort(), ['choiceMadeFor', 'entry', 'mode']);
  const text = JSON.stringify(scope);
  CANARIES.forEach((canary) => assert.equal(text.includes(canary), false));
  assert.equal(selectionSignature(form()).includes('CANARY'), false);
});

// ---------------------------------------------------------------------------------------
// Execution gate
// ---------------------------------------------------------------------------------------

test('every focused scope is blocked from execution; current behavior is not', () => {
  const data = form();
  assert.equal(scopedExecutionGate(null, { data, action: 'configure-aap' }).blocked, false);
  const wizard = createRunScope({ action: 'configure-aap', mode: 'wizard', data });
  assert.equal(scopedExecutionGate(wizard, { data, action: 'configure-aap' }).blocked, false);
  ['quick-only', 'quick-plus-selected'].forEach((mode) => {
    const scope = createRunScope({ action: 'configure-aap', mode, data });
    const gate = scopedExecutionGate(scope, { data, action: 'configure-aap' });
    assert.equal(gate.blocked, true, mode);
    assert.equal(gate.code, 'scoped-execution-pending');
    assert.match(gate.reason, /preview/i);
  });
});

test('a stale focused scope stays blocked instead of silently becoming "run everything"', () => {
  const data = form();
  const scope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const changed = form();
  changed.components = ['provision', 'rhel'];
  const gate = scopedExecutionGate(scope, { data: changed, action: 'configure-aap' });
  assert.equal(gate.blocked, true);
  assert.equal(gate.code, 'scope-stale');
});

test('an unknown mode is treated as no scope (cannot unlock or lock anything)', () => {
  const gate = scopedExecutionGate({ entry: 'configure-aap', mode: 'bogus' }, { data: form(), action: 'configure-aap' });
  assert.equal(gate.blocked, false);
});

// ---------------------------------------------------------------------------------------
// Preview: what the plan says, and does not say
// ---------------------------------------------------------------------------------------

function preview(mode, data = form(), action = 'configure-aap') {
  const runScope = mode ? createRunScope({ action, mode, data }) : null;
  const plan = resolvePreviewPlan({ data, runScope, action });
  return { plan, view: buildRunPlanPreview({ plan, action, runScope, data }), runScope };
}

test('Configure AAP only: AAP actions included, VM saved-not-run, Controller bundle named as skipped', () => {
  const { view } = preview('quick-only');
  assert.equal(view.requested, 'Configure AAP only');
  assert.equal(view.executable.engine, 'standalone');
  assert.deepEqual(view.included.map((i) => i.id), ['aap.galaxy_setup']);
  const vm = view.excluded.find((e) => e.id === 'component:openshift_virt');
  assert.ok(vm);
  assert.match(vm.savedNote, /Still saved/);
  assert.ok(view.excluded.find((e) => e.id === 'aap.controller_apply'), 'Controller apply listed, not hidden');
  assert.equal(view.execution.blocked, true);
});

test('Configure AAP plus selected components is not described as narrower than the engine runs', () => {
  const { plan, view } = preview('quick-plus-selected');
  assert.equal(plan.engine, 'full', 'components force the full engine');
  assert.equal(view.executable.engine, 'full');
  const ids = view.included.map((i) => i.id);
  assert.ok(ids.includes('component:openshift_virt'));
  assert.ok(ids.includes('aap.controller_apply'), 'the Controller bundle is shown as part of the run');
  const bundle = view.included.find((i) => i.id === 'aap.controller_apply');
  assert.equal(bundle.separable, false, 'bundle is not offered as a choice');
  assert.ok(view.dependencies.some((d) => d.id === 'dependency:controller-apply'), 'dependency is named');
  assert.match(view.requested, /plus the components selected/);
});

test('an operation that cannot be excluded on its own is reported as a side effect, not as skipped', () => {
  const { view } = preview('quick-only');
  const effects = view.sideEffects.map((s) => s.effect).join('\n');
  assert.match(effects, /Galaxy credential list/);
  view.sideEffects.forEach((s) => assert.match(s.note, /Cannot be separated/));
});

test('Step 5 statement of how an exclusion works is never "skipped" for engine-mode exclusions', () => {
  const { view } = preview('quick-only');
  const controller = view.excluded.find((e) => e.id === 'aap.controller_apply');
  assert.match(controller.how, /how this kind of run works/);
});

test('current behavior (no scope) is not blocked and not labelled a preview', () => {
  const { view } = preview(null);
  assert.equal(view.execution.blocked, false);
  assert.equal(view.mode, 'wizard');
});

test('missing Galaxy token produces an Edit target on Configure AAP -> Galaxy', () => {
  const data = form({ galaxyToken: '' });
  const { view } = preview('quick-only', data);
  const issue = view.issues.find((i) => /Galaxy/.test(i.message));
  assert.ok(issue, JSON.stringify(view.issues));
  assert.equal(issue.target.kind, 'quick-action');
  assert.equal(issue.target.action, 'configure-aap');
  assert.equal(issue.target.aapTab, 'galaxy');
  assert.equal(issue.target.fallback, false);
});

test('the preview never contains a credential value or a fingerprint', () => {
  ['quick-only', 'quick-plus-selected', 'wizard', null].forEach((mode) => {
    const { view, plan } = preview(mode);
    const text = JSON.stringify(view);
    CANARIES.forEach((canary) => assert.equal(text.includes(canary), false, `${mode}: ${canary}`));
    assert.equal(/fingerprint|sha256|hmac/i.test(text), false, `${mode}: no fingerprint`);
    assert.equal('effectiveData' in view, false);
    assert.equal(Object.keys(plan).includes('effectiveData'), false, 'still non-enumerable');
  });
});

test('the scope-choice question text lists labels only (no values)', () => {
  const choice = runScopeChoiceNeeded({ data: form(), action: 'configure-aap', runScope: null });
  const text = JSON.stringify(choice);
  CANARIES.forEach((canary) => assert.equal(text.includes(canary), false));
});

// ---------------------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------------------

const INIT_ORDER = ['setup', 'path', 'platforms', 'configure', 'review', 'execution'];

test('Configure AAP -> Galaxy -> Review -> Previous returns to Configure AAP -> Galaxy', () => {
  const origin = captureReviewOrigin({ action: 'configure-aap', aapTab: 'galaxy' });
  assert.deepEqual(origin, { action: 'configure-aap', aapTab: 'galaxy' });
  const prev = previousFromReview({ reviewOrigin: origin, initOrder: INIT_ORDER, initStep: 'review' });
  assert.equal(prev.kind, 'quick-action');
  assert.equal(prev.origin.action, 'configure-aap');
  assert.equal(prev.origin.aapTab, 'galaxy');
  assert.equal(isReturnToOrigin({ reviewOrigin: origin, action: 'configure-aap', initStep: 'review' }), true);
  assert.equal(isReturnToOrigin({ reviewOrigin: origin, action: 'configure-aap', initStep: 'execution' }), true);
});

test('Configure OpenShift -> Review -> Previous returns to the original tab', () => {
  const origin = captureReviewOrigin({ action: 'configure-openshift', ocpTab: 'authentication' });
  const prev = previousFromReview({ reviewOrigin: origin, initOrder: INIT_ORDER, initStep: 'review' });
  assert.equal(prev.kind, 'quick-action');
  assert.equal(prev.origin.ocpTab, 'authentication');
});

test('normal wizard navigation: Step 5 Previous goes to Step 4', () => {
  const prev = previousFromReview({ reviewOrigin: null, initOrder: INIT_ORDER, initStep: 'review' });
  assert.deepEqual(prev, { kind: 'wizard-step', step: 'configure' });
});

test('an origin for another action does not hijack Edit', () => {
  const origin = captureReviewOrigin({ action: 'configure-aap', aapTab: 'galaxy' });
  assert.equal(isReturnToOrigin({ reviewOrigin: origin, action: 'configure-openshift', initStep: 'review' }), false);
  assert.equal(isReturnToOrigin({ reviewOrigin: origin, action: 'configure-aap', initStep: 'configure' }), false);
  assert.equal(isReturnToOrigin({ reviewOrigin: null, action: 'configure-aap', initStep: 'review' }), false);
});

test('Quick Action switching: Install AAP origin keeps its own stages', () => {
  const origin = captureReviewOrigin({
    action: 'install-aap', aapInstallerStage: 'configure', aapInstallConfigTab: 'storage', aapTab: 'galaxy'
  });
  assert.equal(origin.aapInstallerStage, 'configure');
  assert.equal(origin.aapInstallConfigTab, 'storage');
  assert.equal(resolverEntryFor('install-aap'), 'install-aap');
  assert.equal(captureReviewOrigin({ action: 'not-an-action' }), null);
});

test('the origin only ever holds identifiers: values, URLs and tokens are dropped', () => {
  const origin = captureReviewOrigin({
    action: 'configure-aap',
    aapTab: GALAXY_TOKEN,
    ocpTab: 'https://api.ocp.example:6443/?token=abc',
    aapInstallConfigTab: 'has space',
    password: ADMIN_PASSWORD,
    wizardData: form()
  });
  assert.deepEqual(origin, { action: 'configure-aap' });
  assert.equal(JSON.stringify(origin).includes('CANARY'), false);
});

test('edit targets map to real Quick Action tabs and wizard steps', () => {
  const galaxy = mapEditTarget({ workspace: 'configure-aap', tab: 'galaxy', field: 'aap.galaxy_hub_token' });
  assert.deepEqual([galaxy.kind, galaxy.action, galaxy.aapTab], ['quick-action', 'configure-aap', 'galaxy']);

  const vault = mapEditTarget({ workspace: 'configure-aap', tab: 'general', field: 'aap.vault_password' });
  assert.equal(vault.aapTab, 'credentials');

  const outside = mapEditTarget({ workspace: 'platform', tab: 'aap', field: 'aap.hostname' }, { operation: null });
  assert.deepEqual([outside.kind, outside.step], ['wizard-step', 'platforms']);

  const component = mapEditTarget({ workspace: 'components', tab: 'openshift_virt' });
  assert.deepEqual([component.kind, component.step, component.componentId], ['wizard-step', 'configure', 'openshift_virt']);

  const ocp = mapEditTarget({ workspace: 'configure-openshift', tab: 'general' });
  assert.deepEqual([ocp.kind, ocp.action], ['quick-action', 'configure-openshift']);
});

test('an unmappable edit target falls back to a safe place, never a dead link', () => {
  [null, undefined, {}, { workspace: 'nope', tab: 'x' }, { workspace: 'platform', tab: 'weird' }].forEach((edit) => {
    const target = mapEditTarget(edit, { operation: 'configure-aap' });
    assert.ok(['quick-action', 'wizard-step'].includes(target.kind), JSON.stringify(edit));
    assert.equal(target.fallback, true, JSON.stringify(edit));
    assert.ok(target.label);
  });
  const noOperation = mapEditTarget({ workspace: 'nope' });
  assert.equal(noOperation.kind, 'wizard-step');
  assert.equal(noOperation.step, 'platforms');
});

test('every target the resolver can emit for a realistic run maps to something navigable', () => {
  const data = form({ galaxyToken: '' });
  data.aap.vault_password = '';
  data.aap.admin_password = '';
  ['quick-only', 'quick-plus-selected', null].forEach((mode) => {
    const { view } = preview(mode, data);
    assert.ok(view.issues.length > 0);
    view.issues.forEach((issue) => {
      assert.ok(['quick-action', 'wizard-step'].includes(issue.target.kind), issue.id);
    });
  });
});

// ---------------------------------------------------------------------------------------
// Draft preservation
// ---------------------------------------------------------------------------------------

test('unsaved Quick Action edits survive a round trip and rebase over newer wizard state', () => {
  const wizard = form();
  const base = clone(wizard);
  const draft = clone(wizard);
  draft.aap.organization = 'EDITED';
  draft.aap.galaxy_hub_token = 'CANARY-typed-in-draft';
  const stash = { base, draft: clone(draft) };

  // Meanwhile the user changed something unrelated in the wizard.
  const newer = clone(wizard);
  newer.git.branch = 'release';
  const restored = rebaseQuickDraft(newer, stash);

  assert.equal(restored.aap.organization, 'EDITED', 'edit kept');
  assert.equal(restored.aap.galaxy_hub_token, 'CANARY-typed-in-draft');
  assert.equal(restored.git.branch, 'release', 'newer wizard state kept');
  assert.deepEqual(restored.component_apps.provision, ['openshift_virt'], 'Step 4 selection untouched');
  assert.equal(newer.aap.organization, 'DEV', 'input not mutated');
});

test('rebase never carries protected paths (AAP enabled, install flags)', () => {
  const base = form();
  const draft = clone(base);
  draft.aap.enabled = false;
  draft.pre_installs = { install_aap: true };
  const restored = rebaseQuickDraft(clone(base), { base, draft });
  assert.equal(restored.aap.enabled, true);
  assert.equal(restored.pre_installs?.install_aap, undefined);
});

test('rebase without a stash returns an unchanged copy', () => {
  const fresh = form();
  const restored = rebaseQuickDraft(fresh, null);
  assert.deepEqual(restored, fresh);
  assert.notEqual(restored, fresh);
});

test('a saved draft then applies exactly as before (Save path unchanged)', () => {
  const wizard = form();
  const draft = clone(wizard);
  draft.aap.organization = 'EDITED';
  assert.equal(diffQuickDraft(wizard, draft).changes.length > 0, true);
  assert.equal(applyQuickDraft(wizard, draft).aap.organization, 'EDITED');
});

// ---------------------------------------------------------------------------------------
// Persistence: refresh clears the scope, nothing leaks to storage
// ---------------------------------------------------------------------------------------

test('persistWizardUiState ignores runScope and reviewOrigin (refresh discards them)', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  try {
    const scope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data: form() });
    persistWizardUiState({
      initStep: 'review',
      visitedInit: ['setup', 'review'],
      wizardUnlocked: 6,
      activeQuickOperation: 'configure-aap',
      runScope: scope,
      reviewOrigin: { action: 'configure-aap', aapTab: 'galaxy' },
      quickDraft: form()
    });
    const stored = [...store.values()].join('\n');
    assert.ok(stored.length > 0);
    assert.equal(/runScope|reviewOrigin|quick-only|choiceMadeFor|galaxy|quickDraft/.test(stored), false, stored);
    CANARIES.forEach((canary) => assert.equal(stored.includes(canary), false));
  } finally {
    delete globalThis.localStorage;
  }
});

// ---------------------------------------------------------------------------------------
// Existing standalone behavior is unchanged
// ---------------------------------------------------------------------------------------

test('with no run scope the resolver result is the same as calling it directly', () => {
  const data = form();
  data.aap.standalone_run = true;
  const direct = resolveRunPlan({ data });
  const viaSession = resolvePreviewPlan({ data, runScope: null, action: null });
  assert.equal(viaSession.engine, direct.engine);
  assert.deepEqual(viaSession.included.map((o) => o.id), direct.included.map((o) => o.id));
  assert.deepEqual(viaSession.excluded.map((o) => o.id), direct.excluded.map((o) => o.id));
});

// ---------------------------------------------------------------------------------------
// Static wiring checks on App.jsx
// ---------------------------------------------------------------------------------------

test('App.jsx never sends run_scope; the server contract is preview-only and rejects focused execution', () => {
  // C1 added the server contract (src/runScopeContract.mjs). The client still sends nothing.
  assert.equal(/run_scope/.test(code('src/App.jsx')), false);
  assert.equal(/run_scope/.test(code('src/runScopeSession.mjs')), false);
  const server = code('server.js');
  assert.match(server, /guardExecutionRunScope\(/);
  assert.match(server, /app\.post\('\/api\/run-plan\/preview'/);
});

test('App.jsx gates both run handlers and the Step 5/6 buttons (C4: server review for Bootstrap, scoped gate for the rest)', () => {
  const app = read('src/App.jsx');
  // Generated playbooks, Simulation and Generate Only never run a focused scope.
  assert.match(app, /const serverScope = serverRunScopeFor\(runScope/);
  assert.match(app, /const scopedGate = focusedKind === 'legacy'/);
  const bootstrap = app.slice(app.indexOf('const runBootstrapInsideContainer = async'));
  assert.ok(bootstrap.slice(0, 3500).includes('runGate({'), 'runBootstrapInsideContainer gated first');
  const playbooks = app.slice(app.indexOf('const runSelectedPlaybooks = async'));
  assert.ok(playbooks.slice(0, 400).includes('scopedGate.blocked'), 'runSelectedPlaybooks gated first');
  // Duplicate-click lock + Install AAP discovery busy also disable Run (P0-B).
  assert.match(app, /isDisabled=\{[\s\S]*?primary\.disabled[\s\S]*?focusedPrimaryBlock[\s\S]*?chartPrimaryBlock[\s\S]*?legacyRunHistory[\s\S]*?bootstrapSubmitBusy[\s\S]*?aapInstallDiscovery\.busy/);
  assert.match(app, /focusedKind !== 'legacy' && !focusedGate\.canRun\)/);
  assert.match(app, /operationReviewCanContinue/);
  assert.match(app, /nfsChartBlocking\.length/);
  assert.match(app, /if \(focusedKind !== 'legacy' && !focusedGate\.canRun\) return;/);
});

test('App.jsx keeps runScope session-only: no storage, no wizardData, no export', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const \[runScope, setRunScope\] = useState\(null\)/);
  assert.match(app, /const \[reviewOrigin, setReviewOrigin\] = useState\(null\)/);
  assert.match(app, /const quickDraftStashRef = useRef\(\{\}\)/);
  // Not passed to the draft/UI-state persistence helpers.
  assert.equal(/persistWizardUiState\(\{[^}]*(runScope|reviewOrigin|quickDraftStash)/s.test(app), false);
  assert.equal(/localStorage[^\n]*(runScope|reviewOrigin|quickDraftStash)/.test(app), false);
  assert.equal(/(runScope|reviewOrigin|quickDraftStash)[^\n]*localStorage/.test(app), false);
  assert.equal(/setWizardData\([^)]*runScope/.test(app), false);
  // Reset on import and on clear.
  const resets = app.match(/quickDraftStashRef\.current = \{\};/g) || [];
  assert.ok(resets.length >= 2, 'stash cleared on import and on reset');
});

test('App.jsx wires the original scope question, the Step 5 selector, the preview and the origin return', () => {
  const app = read('src/App.jsx');
  assert.match(app, /data-testid="run-scope-choice"/);
  assert.match(app, /What should this run cover\?/);
  assert.match(app, /data-testid="run-scope-quick-only"/);
  assert.match(app, /data-testid="run-scope-quick-plus-selected"/);
  assert.match(app, /data-testid="run-scope-wizard"/);
  assert.match(app, /Keep editing/);
  assert.match(app, /<RunScopeSelector/);
  assert.match(app, /resolveScopeOnSave\(/);
  assert.match(app, /runScopeChoiceNeeded\(/);
  const selector = read('src/RunScopeSelector.jsx');
  assert.match(selector, /mode: 'quick-only'/);
  assert.match(selector, /mode: 'quick-plus-selected'/);
  assert.match(selector, /mode: 'wizard'/);
  assert.match(app, /<RunPlanPreview/);
  assert.match(app, /previousFromReview\(\{ reviewOrigin, initOrder, initStep \}\)/);
  assert.match(app, /isReturnToOrigin\(\{ reviewOrigin, action, initStep \}\)/);
  assert.match(app, /captureReviewOrigin\(\{/);
  // Opening a Quick Action never asks. Saving asks only when unrelated components exist.
  const open = app.slice(app.indexOf('const openQuickAction = '), app.indexOf('const closeQuickAction = '));
  assert.equal(/runScopeChoiceNeeded/.test(open), false);
  const save = app.slice(app.indexOf('const saveQuickActionAndContinueToReview = '), app.indexOf('const confirmApplyQuickAction = '));
  assert.match(save, /runScopeChoiceNeeded\(/);
  assert.match(save, /setScopeChoice\(/);
  assert.ok(save.indexOf('runScopeChoiceNeeded(') < save.indexOf('setWizardData('), 'ask before writing the wizard');
});

test('App.jsx does not decide the scope from UI-only exclusions in the payload', () => {
  const app = code('src/App.jsx');
  assert.equal(/effectiveData/.test(app), false, 'the effective configuration never leaves the resolver');
  assert.equal(/resolveRunPlan\(/.test(app), false, 'App uses the session wrapper');
});

test('the preview component renders text only and never takes a fingerprint or configuration', () => {
  const src = code('src/RunPlanPreview.jsx');
  assert.equal(/fingerprint|effectiveData|secretSlots/i.test(src), false);
  assert.match(src, /data-testid="run-plan-preview-blocked"/);
  assert.match(src, /onNavigate\(/);
});
