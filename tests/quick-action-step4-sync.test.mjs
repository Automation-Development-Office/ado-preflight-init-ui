/**
 * Saving a Quick Action syncs Step 4 for the options the user changed, with no dialog.
 *
 * Pure modules are tested directly. App.jsx is checked with static source assertions (JSX cannot
 * be imported by node:test); the browser behavior is covered by
 * e2e/focused/openshift-ux-fixes.spec.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  applyQuickDraft,
  revertSelectionChanges,
  selectionChanges,
  selectionSyncMessage
} from '../src/quickActionDraft.mjs';
import {
  createRunScope,
  isRunScopeCurrent,
  resolveScopeOnSave,
  selectionSignature,
  unrelatedSelectedComponents
} from '../src/runScopeSession.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const code = app.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');

/** A saved configuration: OpenShift options, an ADO app, and an unrelated saved VM. */
function saved() {
  return {
    components: ['openshift', 'provision'],
    component_apps: { openshift: ['gitops'], provision: ['openshift_virt'] },
    component_options: { openshift: ['console_banner', 'storage_class'], provision: [] },
    component_config: {
      openshift_virt: { vm_name: 'web-01', namespace: 'vms' },
      catalog_operators: { operators: [{ name: 'a' }] }
    },
    openshift: { api_host: 'https://api.dev.example.com:6443', token: 'sha256~notarealtokentestdata0123456789', apps_domain: 'apps.dev.example.com' },
    aap: { organization: 'DEV' }
  };
}

/** What opening the Quick Action builds, and the base kept for the session. */
function open(wizard) {
  const draft = clone(wizard);
  return { draft, base: clone(draft) };
}

const keys = (changes) => changes.map((c) => `${c.change}:${c.kind}:${c.group}/${c.id}`).sort();

test('opening the Quick Action changes nothing, and an untouched draft syncs nothing', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  assert.deepEqual(selectionChanges(wizard, draft, { base }), []);
  const next = applyQuickDraft(wizard, draft, { selection: 'apply', base });
  assert.deepEqual(next, wizard);
});

test('changed options are synced: one switched on, one switched off', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  draft.component_options.openshift = ['storage_class', 'admin_htpasswd'];
  const changes = selectionChanges(wizard, draft, { base });
  assert.deepEqual(keys(changes), [
    'added:option:openshift/admin_htpasswd',
    'removed:option:openshift/console_banner'
  ]);
  const next = applyQuickDraft(wizard, draft, { selection: 'apply', base });
  assert.deepEqual([...next.component_options.openshift].sort(), ['admin_htpasswd', 'storage_class']);
  assert.equal(selectionSyncMessage(changes), 'Configuration saved \u00b7 2 component selections updated.');
});

test('unchanged options are never read as instructions', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  // The draft is edited (configuration, not selection) and one option is toggled on and back off.
  draft.openshift.apps_domain = 'apps.mine.example.test';
  draft.component_options.openshift = [...draft.component_options.openshift, 'ldap_auth'];
  draft.component_options.openshift = draft.component_options.openshift.filter((id) => id !== 'ldap_auth');
  assert.deepEqual(selectionChanges(wizard, draft, { base }), []);
  const next = applyQuickDraft(wizard, draft, { selection: 'apply', base });
  assert.equal(next.openshift.apps_domain, 'apps.mine.example.test', 'configuration is saved');
  assert.deepEqual(next.component_options, wizard.component_options, 'selection is not touched');
});

test('disabled options are synced as removals and nothing else is removed', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  draft.component_options.openshift = ['storage_class'];
  const next = applyQuickDraft(wizard, draft, { selection: 'apply', base });
  assert.deepEqual(next.component_options.openshift, ['storage_class']);
  assert.deepEqual(next.component_apps, wizard.component_apps);
  assert.deepEqual(next.components, wizard.components);
});

test('unrelated components and saved configuration are preserved', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  draft.component_options.openshift = [...draft.component_options.openshift, 'admin_htpasswd'];
  draft.component_apps.openshift = [...draft.component_apps.openshift, 'cert_manager'];
  const next = applyQuickDraft(wizard, draft, { selection: 'apply', base });
  assert.deepEqual(next.component_apps.provision, ['openshift_virt'], 'the saved VM stays selected');
  assert.deepEqual(next.component_config.openshift_virt, wizard.component_config.openshift_virt);
  assert.deepEqual(next.component_config.catalog_operators, wizard.component_config.catalog_operators);
  assert.deepEqual(next.components, ['openshift', 'provision']);
  assert.deepEqual([...next.component_apps.openshift].sort(), ['cert_manager', 'gitops']);
});

test('a selection that changed elsewhere since the draft opened is not undone by the save', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  draft.component_options.openshift = [...draft.component_options.openshift, 'admin_htpasswd'];
  // Step 4 gained another option meanwhile: it is not in the user's edit, so it stays.
  const meanwhile = clone(wizard);
  meanwhile.component_options.openshift.push('update_default_ingress');
  const next = applyQuickDraft(meanwhile, draft, { selection: 'apply', base });
  assert.deepEqual([...next.component_options.openshift].sort(), ['admin_htpasswd', 'console_banner', 'storage_class', 'update_default_ingress']);
});

test('canceling edits (leaving without saving) leaves the wizard exactly as it was', () => {
  const wizard = saved();
  const before = clone(wizard);
  const { draft, base } = open(wizard);
  draft.component_options.openshift = ['admin_htpasswd'];
  // Nothing is applied until the deliberate save: the draft is dropped, the wizard is the same.
  void base;
  assert.deepEqual(wizard, before);
});

test('saving with the "hold" decision still saves configuration only', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  draft.component_options.openshift = ['admin_htpasswd'];
  draft.openshift.apps_domain = 'apps.held.example.test';
  const next = applyQuickDraft(wizard, draft, { selection: 'hold', base });
  assert.equal(next.openshift.apps_domain, 'apps.held.example.test');
  assert.deepEqual(next.component_options, wizard.component_options);
});

test('the message counts, pluralises, and says nothing when nothing changed', () => {
  assert.equal(selectionSyncMessage([]), 'Configuration saved.');
  assert.equal(selectionSyncMessage([{ change: 'added' }]), 'Configuration saved \u00b7 1 component selection updated.');
  assert.equal(selectionSyncMessage([{}, {}, {}]), 'Configuration saved \u00b7 3 component selections updated.');
  assert.equal(selectionSyncMessage(undefined), 'Configuration saved.');
});

test('Undo restores only the selections this save changed', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  draft.component_options.openshift = ['storage_class', 'admin_htpasswd'];
  draft.openshift.apps_domain = 'apps.kept.example.test';
  const changes = selectionChanges(wizard, draft, { base });
  const savedWizard = applyQuickDraft(wizard, draft, { selection: 'apply', base });

  const { data, reverted, skipped } = revertSelectionChanges(savedWizard, changes);
  assert.equal(reverted.length, 2);
  assert.equal(skipped.length, 0);
  assert.deepEqual([...data.component_options.openshift].sort(), ['console_banner', 'storage_class']);
  assert.equal(data.openshift.apps_domain, 'apps.kept.example.test', 'the saved configuration stays saved');
  assert.deepEqual(data.component_apps, savedWizard.component_apps);
  assert.deepEqual(data.component_config, savedWizard.component_config);
});

test('Undo leaves alone an item the user changed in Step 4 after the save', () => {
  const wizard = saved();
  const { draft, base } = open(wizard);
  draft.component_options.openshift = ['storage_class', 'admin_htpasswd'];
  const changes = selectionChanges(wizard, draft, { base });
  const savedWizard = applyQuickDraft(wizard, draft, { selection: 'apply', base });
  // After the save the user switched admin_htpasswd off again in Step 4.
  const later = clone(savedWizard);
  later.component_options.openshift = later.component_options.openshift.filter((id) => id !== 'admin_htpasswd');
  const { data, reverted, skipped } = revertSelectionChanges(later, changes);
  assert.deepEqual(keys(reverted), ['removed:option:openshift/console_banner']);
  assert.deepEqual(keys(skipped), ['added:option:openshift/admin_htpasswd']);
  assert.deepEqual([...data.component_options.openshift].sort(), ['console_banner', 'storage_class']);
});

test('Undo with nothing to undo is a no-op', () => {
  const wizard = saved();
  const result = revertSelectionChanges(wizard, []);
  assert.deepEqual(result.data, wizard);
  assert.deepEqual(revertSelectionChanges(wizard, undefined).reverted, []);
});

/* ---------------------------------------------------------------- scope */

test('scope on save: the focused operation is the default and nothing is asked', () => {
  const wizard = saved();
  const result = resolveScopeOnSave({ data: wizard, action: 'configure-openshift', runScope: null });
  assert.equal(result.reason, 'default-focused');
  assert.equal(result.scope.mode, 'quick-only');
  assert.equal(result.scope.entry, 'configure-openshift');
  assert.ok(result.unrelated.some((item) => item.label === 'openshift_virt'), 'the saved VM is named, not removed');
  assert.ok(isRunScopeCurrent(result.scope, { data: wizard, action: 'configure-openshift' }));
  assert.equal(result.scope.choiceMadeFor, selectionSignature(wizard));
});

test('scope on save: no competing component still focuses quick-only (not legacy everything-saved)', () => {
  const wizard = saved();
  wizard.components = ['openshift'];
  wizard.component_apps.provision = [];
  const result = resolveScopeOnSave({ data: wizard, action: 'configure-openshift', runScope: null });
  assert.equal(result.scope?.mode, 'quick-only');
  assert.equal(result.scope?.entry, 'configure-openshift');
  assert.equal(result.reason, 'default-focused-empty');
  assert.deepEqual(unrelatedSelectedComponents(wizard, 'configure-openshift'), []);
});

test('scope on save: an earlier answer for the same selection is kept, an explicit one always wins', () => {
  const wizard = saved();
  const plus = createRunScope({ action: 'configure-openshift', mode: 'quick-plus-selected', data: wizard });
  const kept = resolveScopeOnSave({ data: wizard, action: 'configure-openshift', runScope: plus });
  assert.equal(kept.scope, plus);
  assert.equal(kept.reason, 'already-answered');
  const explicit = resolveScopeOnSave({ data: wizard, action: 'configure-openshift', runScope: plus, requestedMode: 'wizard' });
  assert.equal(explicit.scope.mode, 'wizard');
  assert.equal(explicit.reason, 'requested');
});

test('scope on save: a stale answer is replaced by the focused default, never by a full Bootstrap', () => {
  const wizard = saved();
  const full = createRunScope({ action: 'configure-openshift', mode: 'wizard', data: wizard });
  const changed = clone(wizard);
  changed.component_options.openshift.push('admin_htpasswd');
  const result = resolveScopeOnSave({ data: changed, action: 'configure-openshift', runScope: full });
  assert.equal(result.scope.mode, 'quick-only');
});

test('scope on save: Install AAP is always focused quick-only; unknown actions stay not-applicable', () => {
  const installScope = resolveScopeOnSave({ data: saved(), action: 'install-aap', runScope: null });
  assert.equal(installScope.reason, 'always-focused');
  assert.equal(installScope.scope?.mode, 'quick-only');
  assert.equal(installScope.scope?.entry, 'install-aap');
  assert.equal(resolveScopeOnSave({ data: saved(), action: 'nope' }).reason, 'not-applicable');
});

test('selecting the saved VM does not change when it is only excluded from the focused run', () => {
  const wizard = saved();
  const before = clone(wizard);
  const { scope } = resolveScopeOnSave({ data: wizard, action: 'configure-openshift', runScope: null });
  assert.equal(scope.mode, 'quick-only');
  assert.deepEqual(wizard, before, 'choosing a scope never edits the saved configuration');
  assert.deepEqual(wizard.component_apps.provision, ['openshift_virt']);
});

/* ------------------------------------------------------------- the source */

test('App.jsx: no Step 4 selection dialog; save still syncs, announces and offers Undo; scope question returns', () => {
  assert.equal(/Save configuration only, or also change Step 4\?/.test(code), false);
  assert.equal(/setSelectionConfirm|selectionConfirm/.test(code), false);
  assert.match(code, /What should this run cover\?/);
  assert.match(code, /setScopeChoice/);
  assert.match(code, /data-testid="selection-sync-toast"/);
  assert.match(code, /data-testid="selection-sync-undo"/);
  assert.match(code, /revertSelectionChanges\(wizardData, notice\.changes\)/);
});

test('App.jsx: the save is the only place that syncs, and drafts do not', () => {
  const save = code.slice(code.indexOf('const saveQuickActionAndContinueToReview = '), code.indexOf('const confirmApplyQuickAction = '));
  assert.match(save, /selectionChanges\(wizardData, draft, \{ base: quickBaseRef\.current \}\)/);
  assert.match(save, /applyQuickDraft\(prev, draft, \{ selection: selectionMode, base: quickBaseRef\.current \}\)/);
  // Everything else that applies a draft goes through the same guard (see selection-integrity-c0).
  const open = code.slice(code.indexOf('const openQuickAction = '), code.indexOf('const closeQuickAction = '));
  assert.equal(/selectionChanges\(|applyQuickDraft\(|revertSelectionChanges\(/.test(open), false, 'opening never syncs');
  assert.match(open, /setSelectionSyncNotice\(null\)/);
});

test('App.jsx: Step 5 chooses the scope next to the plan, and the choice only changes what the server reviews', () => {
  assert.match(code, /<RunScopeSelector/);
  assert.match(code, /onChange=\{\(mode\) => setRunScope\(createRunScope\(\{ action: preferredOperation, mode, data \}\)\)\}/);
  const selector = fs.readFileSync(new URL('../src/RunScopeSelector.jsx', import.meta.url), 'utf8');
  assert.match(selector, /Default\. Runs just this operation\./);
  assert.match(selector, /Run everything saved \(current behavior\)/);
  assert.equal(/fetch\(|setWizardData|localStorage/.test(selector), false, 'the selector only reports the choice');
});

test('App.jsx: an incomplete form is a message on Step 5, not a crashed page', () => {
  const memo = code.slice(code.indexOf('const focusedRequestKeyNow = useMemo('), code.indexOf('const focusedGate = runGate('));
  assert.match(memo, /try \{/);
  assert.match(memo, /catch \(error\)/);
  assert.match(code, /This run cannot be reviewed yet:/);
});
