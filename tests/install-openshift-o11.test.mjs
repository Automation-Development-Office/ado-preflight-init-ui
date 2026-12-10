/**
 * O1.1: Install OpenShift ownership and Step 5 validation.
 *
 * Mocks and fixtures only. Nothing here starts an installer, calls Bootstrap or touches a
 * cluster. Browser coverage of the same behavior: e2e/focused/install-openshift-ownership.spec.mjs.
 *
 * Contract under test:
 *   1. Installer-only Step 5 uses the installer's own requirements. It does not ask for a Vault
 *      password, a core target platform, Controller, Git or cluster-token credentials.
 *   2. Install OpenShift is a dedicated operation. Saved components are never run by it, never
 *      changed by it, never trigger a silent fallback to Bootstrap, and a notice says so.
 *   3. Full Bootstrap and the C4 focused AAP operations are unchanged.
 *   4. Real installer execution stays disabled by a constant gate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  buildOperationRecap,
  filterReadinessForOperation,
  operationReviewCanContinue
} from '../src/quickOperationRecap.mjs';
import { resolveBootstrapExecutionOwnership } from '../src/bootstrapExecutionOwnership.mjs';
import { resolveBootstrapOperationLabels } from '../src/bootstrapOperationLabel.mjs';
import { buildBootstrapConsoleSummary } from '../src/executionContext.mjs';
import { buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';
import { describeInstallOpenShiftScope, withoutInstallOpenShift } from '../src/installOpenShiftScope.mjs';
import { listRequiredSecretGaps } from '../src/preflightSecrets.mjs';
import { STEP_STATUS, wizardInitStepStatuses } from '../src/wizardArchitecture.mjs';
import { AGENT_INSTALL_EXECUTION } from '../src/agentInstallChecks.mjs';

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const fixture = (name) => JSON.parse(fs.readFileSync(new URL(name, FIXTURES), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const SECRET = 'CANARY-o11-vault-password';

const CONNECTED = fixture('connected-4.18.input.json');
const DISCONNECTED = fixture('disconnected-4.18.5.input.json');

/** An installer form with no Vault password, no components and no platform. */
function installerForm(installer = CONNECTED, extra = {}) {
  return {
    environment: 'o11',
    domain: 'example.test',
    components: [],
    platform: [],
    aap: { enabled: false },
    git: { auto_push: false },
    pre_installs: { openshift_agent_enabled: true, openshift_agent_flag: true },
    openshift: { api_host: 'https://api.example.test:6443', agent_installer: clone(installer) },
    ...extra
  };
}
const withComponents = (form) => ({
  ...form,
  components: ['openshift'],
  component_apps: { openshift: ['grafana'] },
  component_config: { grafana: { namespace: 'grafana-stack' } }
});

const OP = 'install-openshift';

// ---- 1. Step 5 for the installer only --------------------------------------------------------

test('installer only: no Vault password is required to continue', () => {
  const form = installerForm();
  assert.equal(form.aap.vault_password, undefined);
  const recap = buildOperationRecap(OP, form);
  assert.deepEqual(recap.missing, []);
  assert.equal(operationReviewCanContinue(OP, form), true);
  assert.deepEqual(recap.secretGaps, []);
  assert.ok(!recap.missing.some((item) => /vault/i.test(item)));
  assert.equal(recap.checks.find((check) => check.id === 'credentials').ok, true);
});

test('installer only: no target platform is required to continue', () => {
  const form = installerForm();
  assert.deepEqual(form.components, []);
  assert.equal(operationReviewCanContinue(OP, form), true);
  // The Bootstrap-era requirements that used to leak into this list are dropped for this operation.
  const bootstrapIssues = [
    { step: 'core', message: 'Select at least one target platform' },
    { step: 'core', message: 'Platform for Grafana' },
    { step: 'aap', message: 'Vault password' },
    { step: 'aap', message: 'OpenShift API token' },
    { step: 'path', message: 'Git URL' }
  ];
  assert.deepEqual(filterReadinessForOperation(OP, bootstrapIssues), []);
});

test('installer only: the installer\'s own requirements still block', () => {
  for (const [label, mutate] of [
    ['Pull secret', (f) => { f.openshift.agent_installer.pull_secret = ''; }],
    ['SSH public key', (f) => { f.openshift.agent_installer.ssh_public_key = ''; }],
    ['Cluster name', (f) => { f.openshift.agent_installer.cluster_name = ''; }]
  ]) {
    const form = installerForm();
    mutate(form);
    const recap = buildOperationRecap(OP, form);
    assert.ok(recap.missing.includes(label), `${label} should be missing`);
    assert.equal(operationReviewCanContinue(OP, form), false, label);
  }
});

test('installer only: the recap says what is not checked here and that Bootstrap credentials are not used', () => {
  const lines = buildOperationRecap(OP, installerForm()).lines.join('\n');
  assert.match(lines, /Not checked here: registry reachability/);
  assert.match(lines, /Bootstrap credentials are not used by the installer preparation/);
  assert.doesNotMatch(lines, /Vault Password: Missing/i);
});

test('installer only: the sidebar Review status agrees with Continue without a Vault password', () => {
  const form = installerForm();
  const statuses = wizardInitStepStatuses(form, { preferredOperation: OP, activeQuickOperation: OP });
  assert.equal(statuses.review.status, STEP_STATUS.complete);
  assert.deepEqual(statuses.review.gaps, []);
});

test('installer only: an invalid disconnected configuration still blocks, as a configuration error', () => {
  const bad = { ...clone(DISCONNECTED), disconnected_registry: '', additional_trust_bundle: '' };
  const form = installerForm(bad);
  const recap = buildOperationRecap(OP, form);
  assert.equal(operationReviewCanContinue(OP, form), false);
  assert.ok(recap.missing.some((item) => /Mirror registry image content sources/.test(item)), recap.missing.join('|'));
  // The block is about the installer configuration, not a Bootstrap credential.
  assert.ok(!recap.missing.some((item) => /vault|target platform/i.test(item)));
  const good = installerForm(DISCONNECTED);
  assert.equal(operationReviewCanContinue(OP, good), true);
});

test('installer only: a Vault password that is present changes nothing', () => {
  const form = installerForm();
  form.aap.vault_password = SECRET;
  assert.equal(operationReviewCanContinue(OP, form), true);
  assert.doesNotMatch(JSON.stringify(buildOperationRecap(OP, form)), new RegExp(SECRET));
});

// ---- 2. Ownership: Install OpenShift is dedicated --------------------------------------------

test('saved but unselected components: ownership is Install OpenShift and there is nothing to excuse', () => {
  const form = installerForm(CONNECTED, {
    component_config: { grafana: { namespace: 'grafana-stack' } },
    component_apps: {}
  });
  const ownership = resolveBootstrapExecutionOwnership({ data: form, preferredOperation: OP });
  assert.equal(ownership.owner, OP);
  assert.equal(ownership.savedComponentsExcluded, false);
  assert.deepEqual(ownership.savedComponents, []);
  const scope = describeInstallOpenShiftScope({ data: form, preferredOperation: OP });
  assert.equal(scope.applies, true);
  assert.equal(scope.message, '', 'no notice when no component is selected');
  assert.equal(form.component_config.grafana.namespace, 'grafana-stack');
});

test('Install OpenShift plus selected components: still Install OpenShift, not executable, not Bootstrap', () => {
  const form = withComponents(installerForm());
  const before = clone(form);
  const ownership = resolveBootstrapExecutionOwnership({ data: form, preferredOperation: OP });
  assert.equal(ownership.owner, OP);
  assert.equal(ownership.operationId, OP);
  assert.equal(ownership.executable, false);
  assert.equal(ownership.agentInstall, true);
  assert.equal(ownership.hasComponents, true);
  assert.equal(ownership.savedComponentsExcluded, true);
  assert.ok(ownership.savedComponents.length > 0);
  assert.equal(ownership.bootstrapButtonLabel, 'Start installation');
  assert.doesNotMatch(ownership.bootstrapButtonLabel, /^Run /);
  assert.match(ownership.reason, /Saved components are kept but are not part of this operation/);
  // Resolving ownership never edits the form.
  assert.deepEqual(form, before);
});

test('Install OpenShift plus selected components: a notice says they are excluded, and nothing is changed', () => {
  const form = withComponents(installerForm());
  const before = clone(form);
  const scope = describeInstallOpenShiftScope({ data: form, preferredOperation: OP });
  assert.equal(scope.applies, true);
  assert.equal(scope.savedComponentsExcluded, true);
  assert.match(scope.message, /saved component/);
  assert.match(scope.message, /will not be run or changed by Install OpenShift/);
  assert.match(scope.bootstrapNote, /Bootstrap does not install OpenShift/);
  assert.equal(scope.switchLabel, 'Switch to full Bootstrap');
  assert.ok(scope.labels.includes('grafana'));
  assert.deepEqual(form, before);
});

test('Install OpenShift plus selected components: labels, console summary and planned automation never say Bootstrap run', () => {
  const form = withComponents(installerForm());
  const labels = resolveBootstrapOperationLabels({ data: form, preferredOperation: OP });
  assert.equal(labels.operationTitle, 'Install OpenShift');
  assert.equal(labels.executable, false);
  assert.equal(labels.bootstrapAgainLabel, 'Start installation');
  const summary = buildBootstrapConsoleSummary({ data: form, activeQuickOperation: OP });
  assert.equal(summary.selectionLabel, 'Install OpenShift');
  assert.equal(summary.executable, false);
  assert.match(summary.selectionDetail, /Generate ISO|Installation Console|monitor/);
  assert.equal(buildPlannedAutomationSummary({ data: form, preferredOperation: OP }), null,
    'saved components are not listed as planned work for this operation');
});

test('the saved components stay saved after the operation is resolved, described and reviewed', () => {
  const form = withComponents(installerForm());
  const before = clone(form);
  resolveBootstrapExecutionOwnership({ data: form, preferredOperation: OP });
  describeInstallOpenShiftScope({ data: form, preferredOperation: OP });
  buildOperationRecap(OP, form);
  operationReviewCanContinue(OP, form);
  wizardInitStepStatuses(form, { preferredOperation: OP });
  assert.deepEqual(form, before);
});

// ---- 3. Full Bootstrap and C4 are unchanged --------------------------------------------------

test('full Bootstrap with selected components is unchanged: Components own it and it needs the Vault password', () => {
  const form = withComponents(installerForm());
  form.pre_installs = { openshift_agent_enabled: false, openshift_agent_flag: false };
  const ownership = resolveBootstrapExecutionOwnership({ data: form, preferredOperation: null });
  assert.equal(ownership.owner, 'components');
  assert.equal(ownership.executable, true);
  assert.equal(ownership.bootstrapButtonLabel, 'Run Bootstrap');
  assert.equal(ownership.agentInstall, undefined);
  assert.equal(ownership.savedComponentsExcluded, undefined);
  // The Bootstrap secret rules are untouched, including for a payload that carries the install flag.
  assert.ok(listRequiredSecretGaps(form, { preferredOperation: null }).some((gap) => gap.path === 'aap.vault_password'));
  assert.ok(listRequiredSecretGaps(installerForm(), { preferredOperation: OP }).some((gap) => gap.path === 'aap.vault_password'),
    'the server-side Bootstrap check is not weakened; only the installer preparation review skips it');
});

test('Switch to full Bootstrap is explicit and changes only the install flags', () => {
  const form = withComponents(installerForm());
  const next = withoutInstallOpenShift(form);
  assert.equal(next.pre_installs.openshift_agent_enabled, false);
  assert.equal(next.pre_installs.openshift_agent_flag, false);
  // Everything else, saved components first, is copied through.
  const { pre_installs: _a, ...restBefore } = form;
  const { pre_installs: _b, ...restAfter } = next;
  assert.deepEqual(restAfter, restBefore);
  // The source form is not mutated.
  assert.equal(form.pre_installs.openshift_agent_enabled, true);
  // And now the saved components own the run, as a separate operation.
  const ownership = resolveBootstrapExecutionOwnership({ data: next, preferredOperation: null });
  assert.equal(ownership.owner, 'components');
  assert.equal(ownership.executable, true);
});

test('C4 focused AAP operations are unchanged: they still need the Vault password and target their own steps', () => {
  const aap = {
    environment: 'o11',
    aap: { enabled: true, hostname: 'https://aap.example.test', oauth_token: 'tok-1234567890', organization: 'Default' },
    pre_installs: {}
  };
  for (const operation of ['configure-aap', 'install-aap']) {
    const recap = buildOperationRecap(operation, aap);
    assert.ok(recap.missing.some((item) => /vault password/i.test(item)), `${operation} still requires the Vault password`);
    assert.equal(operationReviewCanContinue(operation, aap), false, operation);
  }
  const aapIssues = [{ step: 'aap', message: 'Vault password' }, { step: 'core', message: 'x' }];
  assert.equal(filterReadinessForOperation('configure-aap', aapIssues).length, 2);
  assert.ok(filterReadinessForOperation('configure-openshift', [{ step: 'core', message: 'x' }]).length === 1,
    'Configure OpenShift filtering is unchanged');
  // A Hub-only focused plan is not affected by an installer flag left on in the saved form.
  const hub = clone(aap);
  hub.aap.hub_publish_ado_collection = true;
  // The installer flag left on in the saved form does not take a Hub-only focused plan.
  hub.pre_installs = { openshift_agent_enabled: true, openshift_agent_flag: true };
  const ownership = resolveBootstrapExecutionOwnership({ data: hub, preferredOperation: 'configure-aap' });
  assert.equal(ownership.owner, 'configure-aap');
  assert.equal(ownership.executable, true);
});

// ---- 4. Execution stays disabled; nothing here can start anything ----------------------------

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const app = read('../src/App.jsx');
const server = read('../server.js');

test('installer execution is still disabled by a constant, with no environment bypass', () => {
  assert.equal(AGENT_INSTALL_EXECUTION.enabled, false);
  assert.ok(Object.isFrozen(AGENT_INSTALL_EXECUTION));
  const handlerStart = server.indexOf("app.post('/api/openshift-agent/run'");
  const handler = server.slice(handlerStart, server.indexOf("app.post('/api/openshift-agent/validate'"));
  assert.match(handler, /AGENT_INSTALL_EXECUTION\.enabled !== true/);
  assert.doesNotMatch(code(handler), /process\.env/);
  assert.match(handler, /agent-install-execution-not-enabled/);
  const checks = read('../src/agentInstallChecks.mjs');
  assert.doesNotMatch(code(checks.slice(checks.indexOf('export const AGENT_INSTALL_EXECUTION'), checks.indexOf('export const AGENT_INSTALL_EXECUTION') + 600)), /process\.env/);
});

test('the scope notice and the scope helper never call a server or start a run', () => {
  const notice = code(read('../src/InstallOpenShiftScopeNotice.jsx'));
  const helper = code(read('../src/installOpenShiftScope.mjs'));
  for (const body of [notice, helper]) {
    assert.doesNotMatch(body, /fetch\(/);
    assert.doesNotMatch(body, /\/api\//);
    assert.doesNotMatch(body, /runBootstrapInsideContainer/);
  }
});

test('App.jsx: Switch to full Bootstrap only changes state and navigates; it does not run anything', () => {
  const start = app.indexOf('const switchToFullBootstrap = () => {');
  assert.ok(start > 0);
  const fn = app.slice(start, app.indexOf('};', start) + 2);
  assert.match(fn, /withoutInstallOpenShift\(prev\)/);
  assert.match(fn, /setActiveQuickOperation\(null\)/);
  assert.match(fn, /goInit\('review'\)/);
  assert.doesNotMatch(fn, /fetch\(|runBootstrapInsideContainer|\/api\//);
});

test('App.jsx: Step 5 for Install OpenShift hides the Bootstrap plan and the Bootstrap run plan', () => {
  assert.match(app, /\{!installOpenShiftOwned && \(\(\) => \{(?:\s*\/\/[^\n]*)*\s*const planView = buildReviewPlanView\(/);
  assert.match(app, /\{!installOpenShiftOwned && \(\(\) => \{\s*\/\/ Focused scope \(C4\): the server's review is the plan/);
  assert.match(app, /<InstallOpenShiftScopeNotice\s+scope=\{installOpenShiftScope\}[\s\S]*?idPrefix="install-step5"/);
  assert.match(app, /<InstallOpenShiftScopeNotice\s+scope=\{installOpenShiftScope\}[\s\S]*?idPrefix="install-step6"/);
});

test('App.jsx: Continue only navigates, and Bootstrap and the installer Run are still refused for this owner', () => {
  assert.match(app, /onContinue=\{\(\{ fingerprint, media \}\) => \{/);
  assert.match(app, /goInit\('execution'\)/);
  assert.match(app, /InstallIsoConsole/);
  assert.doesNotMatch(app.slice(app.indexOf('InstallOpenShiftReview'), app.indexOf('InstallIsoConsole')), /runBootstrapInsideContainer|\/api\/bootstrap/);
  const handler = app.slice(app.indexOf('const runBootstrapInsideContainer = async'), app.indexOf('const runDeployToOpenShift = async'));
  const guard = handler.indexOf('installOpenShiftOwned');
  assert.ok(guard > 0 && guard < handler.indexOf('setBootstrapStatus('), 'the owner is refused before any status or request');
  assert.ok(guard < handler.indexOf('/api/bootstrap'), 'and before the Bootstrap request');
});

test('labels: Step 5 and Step 6 name Install OpenShift, never Bootstrap, for this owner', () => {
  const review = read('../src/InstallOpenShiftReview.jsx');
  assert.match(review, /Continue to Installation/);
  assert.match(app, /InstallOpenShiftReview/);
  assert.match(app, /install-iso-console|InstallIsoConsole/);
  assert.match(app, /sub: installOpenShiftOwned \? 'Generate the bootable ISO and continue installation'/);
  assert.match(app, /\{initStep === 'review' \? 'Continue to Bootstrap' : 'Next'\}/);
  assert.match(app, /ADO Bootstrap Console/);
});

test('O5.3 placement: media radios live on Step 3; Step 5 is read-only with Edit', () => {
  const review = read('../src/InstallOpenShiftReview.jsx');
  const clusterStage = app.slice(
    app.indexOf("stage === 'cluster'"),
    app.indexOf("stage === 'nodes'")
  );
  assert.match(clusterStage, /data-testid="install-media-section"/);
  assert.match(clusterStage, /data-testid="install-media-iso"/);
  assert.match(clusterStage, /data-testid="install-media-pxe"/);
  assert.match(clusterStage, /data-testid="install-boot-artifacts-base-url"/);
  assert.match(review, /data-testid="install-media-review"/);
  assert.match(review, /Edit installation configuration/);
  assert.match(review, /Not configured — manual boot configuration required/);
  assert.doesNotMatch(review, /data-testid="install-media-iso"/);
  assert.doesNotMatch(review, /onMediaChange/);
  assert.match(app, /onEditConfiguration=\{\(\) => \{/);
  assert.match(app, /setAgentInstallerStage\('cluster'\)/);
});
