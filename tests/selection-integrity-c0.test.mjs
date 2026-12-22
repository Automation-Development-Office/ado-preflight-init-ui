/**
 * Phase C0: Step 4 selection integrity and non-destructive Quick Action navigation.
 *
 * Step 4 owns the platform/component selection. A Quick Action never adds, removes or replaces
 * it as a side effect, never wipes saved component configuration, never resets the saved
 * "Run AAP tabs only" scope on open, and never silently picks a side when an unsaved edit and a
 * newer saved value disagree.
 *
 * Pure modules are tested directly. The real server functions (vm extraction) show that the
 * non-destructive "Run AAP tabs only" setter executes exactly like the old destructive one.
 * App.jsx is checked with static source assertions (JSX cannot be imported by node:test).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  applyQuickDraft,
  diffQuickDraft,
  isSelectionPath,
  rebaseQuickDraft,
  rebaseQuickDraftWithConflicts,
  selectionChanges,
  setQuickDraftPath
} from '../src/quickActionDraft.mjs';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import { openshiftConfigureReview } from '../src/openshiftConfigureFlow.mjs';
import { applyStandaloneRun, isStandaloneRun, setRunAapTabsOnly } from '../src/standaloneRun.mjs';
import { resetHubOnlyForFreshConfigureAap } from '../src/bootstrapExecutionPlan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const code = (rel) => read(rel)
  .replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, '')
  .split('\n')
  .map((line) => line.replace(/^\s*\/\/.*$/, ''))
  .join('\n');

const clone = (value) => JSON.parse(JSON.stringify(value));
const CANARY = 'CANARY-secret-4c1d';

/** A realistic saved configuration with a Step 4 selection and saved component configuration. */
function saved(overrides = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      admin_password: `${CANARY}-admin`,
      galaxy_hub_token: `${CANARY}-galaxy`,
      standalone_run: false,
      hub_update_collection_only: false
    },
    hub: { update_only: false },
    openshift: { api_host: 'https://api.ocp.example:6443', token: `${CANARY}-ocp` },
    git: { auto_push: true, vars_only: false, branch: 'main' },
    pre_installs: {},
    components: ['rhel', 'provision'],
    component: 'rhel',
    platform: ['rhel', 'provision'],
    selected_component_apps: ['rhel_register', 'openshift_virt'],
    component_apps: {
      openshift: [], rhel: ['rhel_register'], patching: [], aws: [], provision: ['openshift_virt'], satellite: []
    },
    component_options: { openshift: [], aap: ['dedicated_hub_postgres'] },
    component_config: {
      openshift_virt: { vm_name: 'web-01' },
      rhel_register: { activation_key: 'ak-1' },
      aap: { storage: 'nfs-csi' }
    },
    ...overrides
  };
}

const SELECTION_KEYS = ['components', 'component', 'platform', 'selected_component_apps', 'component_apps'];
const selectionOf = (data) => JSON.stringify(Object.fromEntries(SELECTION_KEYS.map((k) => [k, data[k]])));
const optionsOf = (data) => {
  const copy = clone(data.component_options || {});
  delete copy.aap;
  return JSON.stringify(copy);
};

// ---------------------------------------------------------------------------------------
// Configure OpenShift never selects the OpenShift component
// ---------------------------------------------------------------------------------------

test('Configure OpenShift intent does not append the openshift component', () => {
  [
    saved(),
    saved({ components: [], component: undefined, platform: [], selected_component_apps: [] }),
    saved({ components: ['rhel'] }),
    saved({ components: ['all'] })
  ].forEach((wizard) => {
    const next = applyQuickOperationIntent(wizard, 'configure-openshift');
    assert.deepEqual(next.components, wizard.components);
    assert.equal(selectionOf(next), selectionOf(wizard));
    assert.equal(optionsOf(next), optionsOf(wizard));
    // Saved apps/options stay; Configure OpenShift only clears leftover Install AAP intent flags.
    assert.deepEqual(next.component_config.openshift_virt, wizard.component_config.openshift_virt, 'saved component configuration kept');
    assert.deepEqual(next.component_config.rhel_register, wizard.component_config.rhel_register, 'saved component configuration kept');
    assert.equal(next.component_config.aap.storage, wizard.component_config.aap.storage);
    assert.equal(next.component_config.aap.install_during_bootstrap, false);
    assert.equal(next.pre_installs?.install_aap, false);
  });
});

test('no Quick Action intent changes the Step 4 selection or component configuration', () => {
  ['install-aap', 'install-openshift', 'configure-aap', 'configure-openshift'].forEach((action) => {
    const wizard = saved();
    const next = applyQuickOperationIntent(wizard, action);
    assert.equal(selectionOf(next), selectionOf(wizard), action);
    assert.equal(optionsOf(next), optionsOf(wizard), action);
    // Existing saved component configuration is preserved (install-aap only adds its own aap keys).
    assert.deepEqual(next.component_config.openshift_virt, wizard.component_config.openshift_virt, action);
    assert.deepEqual(next.component_config.rhel_register, wizard.component_config.rhel_register, action);
  });
});

test('Configure OpenShift review says OpenShift is not selected, does not select it, and still allows Continue', () => {
  const review = openshiftConfigureReview({
    components: ['rhel'],
    openshift: { api_host: 'https://api.example.com:6443', token: 'tok' },
    component_options: { openshift: ['console_banner'] }
  });
  assert.equal(review.hasPlatform, false);
  assert.equal(review.ready, true, 'existing contract: warning, not a blocker');
  assert.ok(review.lines.some((line) => /Step 4/.test(line)));
  assert.ok(review.warnings.length === 1 && /Step 4/.test(review.warnings[0]));
});

// ---------------------------------------------------------------------------------------
// Draft save never changes components or component_apps unless the user agrees
// ---------------------------------------------------------------------------------------

function draftWithSideEffects(wizard) {
  const draft = clone(wizard);
  // What the old form helpers did to a draft as a side effect.
  draft.components = [...draft.components, 'openshift'];
  draft.component = 'openshift';
  draft.platform = ['openshift'];
  draft.selected_component_apps = [];
  // And what a user may explicitly toggle inside Configure OpenShift.
  draft.component_apps.openshift = ['acm'];
  draft.component_options.openshift = ['console_banner'];
  // A plain configuration edit.
  draft.openshift.api_host = 'https://api.other.example:6443';
  return draft;
}

test('saving a draft leaves components, component and platform exactly as saved, in every mode', () => {
  const wizard = saved();
  const draft = draftWithSideEffects(wizard);
  ['hold', 'apply'].forEach((selection) => {
    const next = applyQuickDraft(wizard, draft, { selection });
    assert.deepEqual(next.components, wizard.components, selection);
    assert.equal(next.component, wizard.component, selection);
    assert.deepEqual(next.platform, wizard.platform, selection);
    assert.deepEqual(next.selected_component_apps, wizard.selected_component_apps, selection);
    assert.equal(next.openshift.api_host, 'https://api.other.example:6443', 'configuration edit still saves');
  });
});

test('by default a draft cannot change component_apps or component_options of a platform group', () => {
  const wizard = saved();
  const draft = draftWithSideEffects(wizard);
  const next = applyQuickDraft(wizard, draft);
  assert.deepEqual(next.component_apps, wizard.component_apps);
  assert.deepEqual(next.component_options.openshift, wizard.component_options.openshift);
  assert.equal(next.openshift.api_host, 'https://api.other.example:6443');
});

test('selection edits apply only with explicit consent, and then only those', () => {
  const wizard = saved();
  const draft = draftWithSideEffects(wizard);
  const next = applyQuickDraft(wizard, draft, { selection: 'apply' });
  assert.deepEqual(next.component_apps.openshift, ['acm']);
  assert.deepEqual(next.component_options.openshift, ['console_banner']);
  assert.deepEqual(next.component_apps.rhel, ['rhel_register'], 'other groups untouched');
  assert.deepEqual(next.component_apps.provision, ['openshift_virt']);
});

test('selectionChanges lists exactly what consent would apply, identifiers only', () => {
  const wizard = saved();
  const draft = draftWithSideEffects(wizard);
  const changes = selectionChanges(wizard, draft);
  assert.deepEqual(
    changes.map((c) => `${c.change}:${c.kind}:${c.group}/${c.id}`).sort(),
    ['added:app:openshift/acm', 'added:option:openshift/console_banner']
  );
  assert.equal(JSON.stringify(changes).includes('CANARY'), false);
  assert.deepEqual(selectionChanges(wizard, clone(wizard)), []);
  const removed = clone(wizard);
  removed.component_apps.rhel = [];
  assert.deepEqual(selectionChanges(wizard, removed).map((c) => c.change), ['removed']);
});

test('AAP configuration options are not a Step 4 selection and still save', () => {
  assert.equal(isSelectionPath('component_options.aap'), false);
  assert.equal(isSelectionPath('component_options.openshift'), true);
  assert.equal(isSelectionPath('component_apps.provision'), true);
  assert.equal(isSelectionPath('component_config.openshift_virt.vm_name'), false);
  const wizard = saved();
  const draft = clone(wizard);
  draft.component_options.aap = ['dedicated_hub_postgres', 'hub_s3'];
  assert.deepEqual(selectionChanges(wizard, draft), []);
  assert.deepEqual(applyQuickDraft(wizard, draft).component_options.aap, ['dedicated_hub_postgres', 'hub_s3']);
});

test('saved component configuration survives a draft save', () => {
  const wizard = saved();
  const draft = clone(wizard);
  draft.aap.organization = 'EDITED';
  const next = applyQuickDraft(wizard, draft, { selection: 'hold' });
  assert.deepEqual(next.component_config, wizard.component_config);
});

test('the full Configure OpenShift save flow keeps the saved selection', () => {
  const wizard = saved();
  const draft = draftWithSideEffects(wizard);
  const next = applyQuickOperationIntent(applyQuickDraft(wizard, draft, { selection: 'hold' }), 'configure-openshift');
  assert.equal(selectionOf(next), selectionOf(wizard));
  assert.equal(optionsOf(next), optionsOf(wizard));
  assert.deepEqual(next.component_config.openshift_virt, wizard.component_config.openshift_virt);
  assert.deepEqual(next.component_config.rhel_register, wizard.component_config.rhel_register);
  assert.equal(next.component_config.aap.storage, wizard.component_config.aap.storage);
  assert.equal(next.component_config.aap.install_during_bootstrap, false);
  assert.equal(next.pre_installs?.install_aap, false);
});

test('every Quick Action save flow keeps the saved selection when the user holds it', () => {
  ['install-aap', 'configure-aap', 'configure-openshift'].forEach((action) => {
    const wizard = saved();
    const draft = draftWithSideEffects(wizard);
    const next = applyQuickOperationIntent(applyQuickDraft(wizard, draft), action);
    assert.equal(selectionOf(next), selectionOf(wizard), action);
    assert.equal(optionsOf(next), optionsOf(wizard), action);
  });
});

// ---------------------------------------------------------------------------------------
// "Run AAP tabs only": non-destructive setter, same execution
// ---------------------------------------------------------------------------------------

/** The setter the form used before C0, copied here only to prove the new one runs the same. */
function legacyDestructiveSetter(prev, value) {
  const copy = clone(prev);
  if (!copy.aap) copy.aap = {};
  copy.aap.standalone_run = value === true;
  copy.aap.hub_update_collection_only = value === true;
  if (!copy.hub) copy.hub = {};
  copy.hub.update_only = value === true;
  if (value === true) {
    copy.components = [];
    delete copy.component;
    copy.platform = [];
    copy.selected_component_apps = [];
    copy.component_config = {};
    copy.component_options = {};
    if (!copy.git) copy.git = {};
    copy.git.vars_only = false;
    copy.git.auto_push = false;
  }
  return copy;
}

test('turning Run AAP tabs only on changes only the three flags', () => {
  const wizard = saved();
  const on = setRunAapTabsOnly(wizard, true);
  assert.equal(isStandaloneRun(on), true);
  assert.deepEqual([on.aap.standalone_run, on.aap.hub_update_collection_only, on.hub.update_only], [true, true, true]);
  const strip = (d) => {
    const c = clone(d);
    delete c.hub; delete c.aap.standalone_run; delete c.aap.hub_update_collection_only;
    return JSON.stringify(c);
  };
  const base = clone(wizard);
  delete base.hub; delete base.aap.standalone_run; delete base.aap.hub_update_collection_only;
  assert.equal(strip(on), JSON.stringify(base), 'nothing but the flags changed');
  assert.deepEqual(on.component_config, wizard.component_config);
  assert.equal(on.git.auto_push, true);
});

test('Run AAP tabs only on then off restores the saved configuration exactly', () => {
  const wizard = saved();
  const roundTrip = setRunAapTabsOnly(setRunAapTabsOnly(wizard, true), false);
  assert.equal(JSON.stringify(roundTrip), JSON.stringify(setRunAapTabsOnly(wizard, false)));
  assert.equal(selectionOf(roundTrip), selectionOf(wizard));
  assert.deepEqual(roundTrip.component_config, wizard.component_config);
  // The destructive setter could not do this.
  const destroyed = legacyDestructiveSetter(legacyDestructiveSetter(wizard, true), false);
  assert.notDeepEqual(destroyed.component_config, wizard.component_config);
});

test('the run executes the same either way: the effective copy and the real server agree', () => {
  const serverFns = loadServerFunctions(['normalizePreflightPayload', 'aapStandaloneRun']);
  const run = (form) => {
    const normalized = JSON.parse(JSON.stringify(serverFns.normalizePreflightPayload(clone(form))));
    return {
      standalone: serverFns.aapStandaloneRun(normalized),
      components: normalized.components,
      component_apps: normalized.component_apps,
      component_options: normalized.component_options,
      component_config: normalized.component_config,
      vars_only: normalized.git?.vars_only,
      auto_push: normalized.git?.auto_push
    };
  };
  const wizard = saved();
  // What is sent for a standalone run is the effective copy (the form payload builder strips
  // components and configuration the same way: see the next test). Same input to the server.
  const effectiveNew = applyStandaloneRun(setRunAapTabsOnly(wizard, true));
  const effectiveLegacy = applyStandaloneRun(legacyDestructiveSetter(wizard, true));
  assert.deepEqual(effectiveNew.components, effectiveLegacy.components);
  assert.deepEqual(effectiveNew.component_apps, effectiveLegacy.component_apps);
  assert.deepEqual(effectiveNew.component_config, {}, 'no component configuration is run in AAP-tabs-only mode');
  assert.equal(effectiveNew.git.auto_push, false);
  assert.equal(effectiveNew.git.vars_only, false);
  const viaNew = run(effectiveNew);
  const viaLegacy = run(effectiveLegacy);
  assert.equal(viaNew.standalone, true);
  assert.equal(viaNew.components.length, 0);
  assert.deepEqual(viaNew.component_apps, viaLegacy.component_apps);
  assert.equal(viaNew.auto_push, viaLegacy.auto_push);
  assert.equal(viaNew.vars_only, viaLegacy.vars_only);
});

test('the form payload builder still strips components and configuration for a standalone run', () => {
  const app = code('src/App.jsx');
  const payload = body(app, 'const buildPreflightPayload = () => {', 'const staleConsoleIsolatedForDigestRef');
  assert.match(payload, /if \(payload\.aap\.standalone_run === true\) \{[\s\S]*?payload\.components = \[\];[\s\S]*?payload\.component_config = \{\};[\s\S]*?payload\.component_options = \{\};/);
  assert.match(payload, /payload\.git\.auto_push = false/);
});

test('Run AAP tabs only off matches the legacy off for execution', () => {
  const serverFns = loadServerFunctions(['normalizePreflightPayload', 'aapStandaloneRun']);
  const wizard = saved();
  const off = setRunAapTabsOnly(wizard, false);
  const normalized = JSON.parse(JSON.stringify(serverFns.normalizePreflightPayload(clone(off))));
  assert.equal(serverFns.aapStandaloneRun(normalized), false);
  assert.deepEqual(normalized.components, wizard.components);
});

test('setRunAapTabsOnly does not mutate its input', () => {
  const wizard = Object.freeze(clone(saved()));
  assert.doesNotThrow(() => setRunAapTabsOnly(wizard, true));
});

// ---------------------------------------------------------------------------------------
// Opening Configure AAP does not reset the saved scope
// ---------------------------------------------------------------------------------------

test('App.jsx no longer resets hub-only when a Quick Action opens', () => {
  const app = code('src/App.jsx');
  assert.equal(/resetHubOnlyForFreshConfigureAap/.test(app), false);
  const open = app.slice(app.indexOf('const openQuickAction = '), app.indexOf('const closeQuickAction = '));
  assert.equal(/standalone_run|hub_update_collection_only|update_only/.test(open), false);
  assert.match(app, /data-testid="hub-only-saved-notice"/);
});

test('the legacy reset helper still exists for compatibility and still does what it did', () => {
  const reset = resetHubOnlyForFreshConfigureAap(setRunAapTabsOnly(saved(), true));
  assert.equal(isStandaloneRun(reset), false);
  assert.deepEqual(reset.components, saved().components);
});

// ---------------------------------------------------------------------------------------
// Draft rebasing: conflicts are reported, never silently resolved
// ---------------------------------------------------------------------------------------

function stashFor(base, mutate) {
  const draft = clone(base);
  mutate(draft);
  return { base: clone(base), draft };
}

test('an edit to a field the saved configuration did not change is re-applied', () => {
  const base = saved();
  const stash = stashFor(base, (d) => { d.aap.organization = 'MINE'; });
  const fresh = clone(base);
  fresh.git.branch = 'release'; // unrelated newer saved change
  const { draft, conflicts } = rebaseQuickDraftWithConflicts(fresh, stash);
  assert.equal(draft.aap.organization, 'MINE');
  assert.equal(draft.git.branch, 'release', 'unrelated newer value not overwritten');
  assert.deepEqual(conflicts, []);
});

test('a Galaxy token edit and a different saved field changed meanwhile: both survive', () => {
  const base = saved();
  const stash = stashFor(base, (d) => { d.aap.galaxy_hub_token = `${CANARY}-typed`; });
  const fresh = clone(base);
  fresh.aap.hostname = 'https://aap.new.example';
  const { draft, conflicts } = rebaseQuickDraftWithConflicts(fresh, stash);
  assert.equal(draft.aap.galaxy_hub_token, `${CANARY}-typed`);
  assert.equal(draft.aap.hostname, 'https://aap.new.example');
  assert.deepEqual(conflicts, []);
});

test('the same credential changed in both places is a conflict, and the saved value stays', () => {
  const base = saved();
  const stash = stashFor(base, (d) => { d.aap.galaxy_hub_token = `${CANARY}-mine`; });
  const fresh = clone(base);
  fresh.aap.galaxy_hub_token = `${CANARY}-newer-saved`;
  const { draft, conflicts } = rebaseQuickDraftWithConflicts(fresh, stash);
  assert.equal(draft.aap.galaxy_hub_token, `${CANARY}-newer-saved`, 'neither silently overwritten');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].path, 'aap.galaxy_hub_token');
  assert.equal(conflicts[0].secret, true);
  assert.equal(conflicts[0].mine, `${CANARY}-mine`, 'kept so the user can choose');
  // What the UI may show never contains a credential.
  assert.equal(conflicts[0].mineDisplay, '(hidden)');
  assert.equal(conflicts[0].savedDisplay, '(hidden)');
});

test('a non-secret conflict shows both values so the user can choose', () => {
  const base = saved();
  const stash = stashFor(base, (d) => { d.aap.organization = 'MINE'; });
  const fresh = clone(base);
  fresh.aap.organization = 'SAVED-NEW';
  const { draft, conflicts } = rebaseQuickDraftWithConflicts(fresh, stash);
  assert.equal(draft.aap.organization, 'SAVED-NEW');
  assert.deepEqual(
    [conflicts[0].path, conflicts[0].savedDisplay, conflicts[0].mineDisplay, conflicts[0].secret],
    ['aap.organization', 'SAVED-NEW', 'MINE', false]
  );
});

test('no conflict when the saved value already equals the edit', () => {
  const base = saved();
  const stash = stashFor(base, (d) => { d.aap.organization = 'SAME'; });
  const fresh = clone(base);
  fresh.aap.organization = 'SAME';
  assert.deepEqual(rebaseQuickDraftWithConflicts(fresh, stash).conflicts, []);
});

test('a deleted field conflicts too when the saved value moved', () => {
  const base = saved();
  const stash = stashFor(base, (d) => { delete d.aap.organization; });
  const fresh = clone(base);
  fresh.aap.organization = 'CHANGED';
  const { draft, conflicts } = rebaseQuickDraftWithConflicts(fresh, stash);
  assert.equal(draft.aap.organization, 'CHANGED');
  assert.equal(conflicts[0].path, 'aap.organization');
  assert.equal(conflicts[0].mine, undefined);
});

test('choosing "use my edit" sets or deletes exactly that field', () => {
  const draft = clone(saved());
  setQuickDraftPath(draft, 'aap.organization', 'MINE');
  assert.equal(draft.aap.organization, 'MINE');
  setQuickDraftPath(draft, 'aap.organization', undefined);
  assert.equal('organization' in draft.aap, false);
  assert.equal(draft.aap.hostname, 'https://aap.example');
});

test('rebase never carries protected or selection-owner paths from a stash', () => {
  const base = saved();
  const stash = stashFor(base, (d) => {
    d.components = ['openshift'];
    d.platform = ['openshift'];
    d.aap.enabled = false;
  });
  const { draft } = rebaseQuickDraftWithConflicts(clone(base), stash);
  assert.deepEqual(draft.components, base.components);
  assert.deepEqual(draft.platform, base.platform);
  assert.equal(draft.aap.enabled, true);
  assert.equal(JSON.stringify(rebaseQuickDraft(clone(base), stash)), JSON.stringify(draft), 'wrapper agrees');
});

test('an empty secret in a stash never wipes a saved secret', () => {
  const base = saved();
  const stash = stashFor(base, (d) => { d.aap.admin_password = ''; });
  const { draft, conflicts } = rebaseQuickDraftWithConflicts(clone(base), stash);
  assert.equal(draft.aap.admin_password, base.aap.admin_password);
  assert.deepEqual(conflicts, []);
  assert.equal(diffQuickDraft(base, stash.draft).changes.some((c) => c.path === 'aap.admin_password'), false);
});

// ---------------------------------------------------------------------------------------
// Static audit of every Quick Action entry, Save, Continue, Back and rebase path in App.jsx
// ---------------------------------------------------------------------------------------

function body(app, startMarker, endMarker) {
  const start = app.indexOf(startMarker);
  assert.ok(start >= 0, `missing ${startMarker}`);
  const end = app.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, `missing end ${endMarker}`);
  return app.slice(start, end);
}

const SELECTION_WRITE = /(\.components\s*=[^=]|\.component\s*=[^=]|\.platform\s*=[^=]|component_apps\s*(\.|\[)[^=\n]*=[^=]|component_apps\s*=[^=]|component_options\s*=[^=]|selected_component_apps\s*=[^=])/;

test('no Quick Action entry, stash, close, rebase or save path writes the selection directly', () => {
  const app = code('src/App.jsx');
  [
    body(app, 'const stashOpenQuickDraft = ', 'const openQuickAction = '),
    body(app, 'const openQuickAction = ', 'const closeQuickAction = '),
    body(app, 'const closeQuickAction = ', 'const useMyUnsavedValue = '),
    body(app, 'const useMyUnsavedValue = ', 'const reviewQuickAction = '),
    body(app, 'const saveQuickActionAndContinueToReview = ', 'const confirmApplyQuickAction = '),
    body(app, 'const confirmApplyQuickAction = ', 'const setAttachAapLicense = ')
  ].forEach((fn, index) => {
    assert.equal(SELECTION_WRITE.test(fn), false, `path ${index} writes the selection: ${fn.match(SELECTION_WRITE)?.[0]}`);
  });
});

test('every applyQuickDraft call goes through the selection guard', () => {
  const app = code('src/App.jsx');
  const calls = app.match(/applyQuickDraft\([^)]*\)/g) || [];
  assert.ok(calls.length >= 3);
  calls.forEach((call) => {
    // Either the explicit mode is passed, or the guarded default ('hold') is relied on.
    assert.ok(/selection: selectionMode/.test(call) || /applyQuickDraft\(prev, draft\)/.test(call), call);
  });
  const save = body(app, 'const saveQuickActionAndContinueToReview = ', 'const confirmApplyQuickAction = ');
  assert.match(save, /selectionChanges\(wizardData, draft, \{ base: quickBaseRef\.current \}\)/);
  // Step 4 selection is still applied without a confirm dialog. The run-scope question may
  // pause the save; Keep editing writes nothing.
  assert.equal(/setSelectionConfirm\(/.test(save), false);
  assert.match(save, /runScopeChoiceNeeded\(/);
  assert.match(save, /setScopeChoice\(/);
  assert.match(save, /setSelectionSyncNotice\(/);
  assert.ok(save.indexOf('selectionChanges(') < save.indexOf('resolveScopeOnSave('), 'selection computed before scope');
  assert.ok(save.indexOf('runScopeChoiceNeeded(') < save.indexOf('setWizardData('), 'scope question happens before save');
});

test('form helpers do not select OpenShift from inside a Quick Action', () => {
  const app = code('src/App.jsx');
  assert.match(app, /enabled && !quickActionRef\.current/);
  assert.match(app, /!quickActionRef\.current && enabled/);
});

test('the only remaining use of the legacy setter is clearing a saved flag, and it clears nothing else', () => {
  const app = code('src/App.jsx');
  const setter = body(app, 'const setAapStandaloneRun = ', 'const setAapHubPushEe = ');
  assert.match(setter, /setRunAapTabsOnly\(prev/);
  assert.equal(/component_config\s*=\s*\{\}|components\s*=\s*\[\]|auto_push\s*=\s*false/.test(setter), false);
  // The checkbox is retired (C4 regression fix): nothing offers to turn the legacy flag ON.
  assert.equal(/onChange=\{\(_, v\) => setAapStandaloneRun\(v\)\}/.test(app), false);
  assert.equal(/id="aap-standalone-run-hub"/.test(app), false);
  assert.equal(/setAapStandaloneRun\(true\)/.test(app), false);
  assert.match(app, /onClick=\{\(\) => setAapStandaloneRun\(false\)\}/);
});

test('conflicts are shown without values for secrets and values stay out of React state', () => {
  const app = code('src/App.jsx');
  assert.match(app, /data-testid="draft-edit-conflicts"/);
  assert.match(app, /rebased\.conflicts\.map\(\(\{ mine, saved, \.\.\.safe \}\) => safe\)/);
  assert.match(app, /quickConflictMineRef = useRef\(\{\}\)/);
  assert.equal(/localStorage[^\n]*(quickConflict|draftConflicts)/.test(app), false);
});

test('Quick Actions keep the Step 4 selection when navigating: back, switch and sidebar only stash or discard drafts', () => {
  const app = code('src/App.jsx');
  const close = body(app, 'const closeQuickAction = ', 'const useMyUnsavedValue = ');
  assert.equal(/setWizardData/.test(close), false);
  const open = body(app, 'const openQuickAction = ', 'const closeQuickAction = ');
  // The only saved-state write left in open is none: it builds a draft and sets UI state.
  assert.equal(/setWizardData\(/.test(open), false);
});

test('secrets in drafts do not reach the selection prompt', () => {
  const wizard = saved();
  const draft = draftWithSideEffects(wizard);
  draft.aap.galaxy_hub_token = `${CANARY}-typed`;
  assert.equal(JSON.stringify(selectionChanges(wizard, draft)).includes('CANARY'), false);
});
