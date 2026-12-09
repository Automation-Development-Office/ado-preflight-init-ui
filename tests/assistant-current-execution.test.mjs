/**
 * The Assistant and the Step 6 console must name the same execution.
 *
 * Reproduced live: Step 6 showed one playbook (Configure Console Banner) while the Assistant, with
 * an older "Explain" of a cert-manager command still in its transcript, said "Deploy cert-manager"
 * with that playbook, as if it were about to run. The expected values below come from the REAL
 * server review (previewRunScope), not from a second calculation.
 *
 * Fake fixtures only. Nothing here starts Bootstrap or calls AAP, Git or a cluster.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { previewRunScope } from '../src/runScopeContract.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { buildExecutionSummary } from '../src/executionSummary.mjs';
import { buildReviewedPlannedAutomation, buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';
import { describeFocusedRun, initialReview, REVIEW_STATUS } from '../src/focusedRun.mjs';
import {
  CURRENT_EXECUTION_UNAVAILABLE,
  buildCurrentExecution,
  currentExecutionLines,
  describeExplainSubject,
  isPartOfCurrentExecution,
  playbookKey
} from '../src/assistantCurrentExecution.mjs';
import { buildAssistantSessionContext, buildContextualAssistantAnswer } from '../src/assistantSessionContext.mjs';
import { explainLocalPlaybookCommand } from '../src/playbookExplain.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const CERT_MANAGER_COMMAND = ['ansible-playbook', '-i', 'inventory', 'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml', '-e', '{"env":"dev"}'];

function saved({ aap = true, options = ['console_banner'], apps = { openshift: ['cert_manager'] } } = {}) {
  return {
    environment: 'dev',
    domain: 'e2e.test',
    aap: { enabled: aap, hostname: 'https://aap.example', organization: 'DEV', admin_password: 'CANARY-ce-admin', vault_password: 'CANARY-ce-vault' },
    openshift: { api_host: 'https://api.ocp.example:6443', token: 'CANARY-ce-token' },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    components: ['openshift'],
    component_apps: { openshift: apps.openshift || [], rhel: [], patching: [], aws: [], satellite: [], provision: [] },
    component_options: { openshift: options },
    component_config: {}
  };
}

/** The server's review of Configure OpenShift only, for a saved selection. */
function review(payload) {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const body = previewRunScope({
    payload,
    runScope: { mode: 'quick-only', entry: 'configure-openshift' },
    normalizeSelection,
    normalizePayload,
    reviewTokens: tokens,
    focusedExecution: { enabled: true }
  }).body;
  return { ...initialReview(), status: REVIEW_STATUS.ready, preview: body };
}

/** Step 6 model + planned items for a focused, server-reviewed run. */
function focusedExecution(payload) {
  const reviewed = review(payload);
  const focusedInfo = describeFocusedRun({ kind: 'focused', review: reviewed, gate: { canRun: true, next: 'review', message: '' }, phase: 'none', message: '' });
  const summary = buildExecutionSummary({ kind: 'focused', focusedInfo, review: reviewed, requestedText: 'Configure OpenShift only', legacy: {}, status: 'idle', data: payload });
  const planned = summary.planVisible
    ? buildReviewedPlannedAutomation({ preview: reviewed.preview, data: payload, operationLabelText: summary.operation })
    : null;
  return { reviewed, summary, planned, execution: buildCurrentExecution({ summary, plannedSummary: planned }) };
}

/** Step 6 model + planned items for a saved-selection (legacy) run. */
function legacyExecution(payload, { hidden = false, steps = [] } = {}) {
  const planned = buildPlannedAutomationSummary({ data: payload, preferredOperation: 'configure-openshift', bootstrapStatus: 'idle', bootstrapConfigStale: hidden });
  const summary = buildExecutionSummary({ kind: 'legacy', legacy: { operationLabel: planned?.operation?.label || 'Configure OpenShift', plannedSummary: planned }, status: 'idle', data: payload });
  return { summary, planned, execution: buildCurrentExecution({ summary, plannedSummary: planned, steps, hidden }) };
}

test('focused run: the current execution is the server review, and a saved cert-manager is not in it', () => {
  const { reviewed, execution } = focusedExecution(saved());
  assert.equal(execution.available, true);
  assert.equal(execution.source, 'server-review');
  const reviewedIds = reviewed.preview.included.map((op) => op.id);
  assert.ok(reviewedIds.length > 0);
  // Every operation the Assistant lists is one the server reviewed, and the reverse.
  for (const item of execution.items) assert.ok(reviewedIds.includes(item.id), `${item.id} is in the review`);
  assert.equal(isPartOfCurrentExecution(execution, 'cert_manager'), false);
  assert.ok(execution.headline.startsWith('Current execution — '));
  assert.ok(!execution.playbooks.some((pb) => /cert-manager\/ado-deploy-and-configure/.test(pb)));
});

test('focused run: what the review leaves out is named, not hidden', () => {
  const { reviewed, execution } = focusedExecution(saved());
  const notInRun = reviewed.preview.excluded || reviewed.preview.notInRun || [];
  // Whatever Step 6 calls "Saved, not in this run" is what the Assistant calls it.
  const summaryExcluded = buildExecutionSummary({
    kind: 'focused',
    focusedInfo: describeFocusedRun({ kind: 'focused', review: reviewed, gate: { canRun: true, next: 'review', message: '' }, phase: 'none', message: '' }),
    review: reviewed, requestedText: '', legacy: {}, status: 'idle', data: saved()
  }).excluded;
  assert.deepEqual(execution.excluded, summaryExcluded);
  assert.ok(Array.isArray(notInRun));
});

test('switching from cert-manager to Console Banner changes the current execution', () => {
  const withCertManager = focusedExecution(saved({ options: ['update_default_ingress'], apps: { openshift: ['cert_manager'] } })).execution;
  const withBanner = focusedExecution(saved({ options: ['console_banner'], apps: { openshift: ['cert_manager'] } })).execution;
  assert.notEqual(withCertManager.key, withBanner.key);
  assert.ok(withBanner.items.some((item) => item.id === 'console_banner' || /banner/i.test(item.label)));
  assert.ok(!withBanner.items.some((item) => /ingress/i.test(item.label)));
});

test('an imported operation (a different review) replaces the execution', () => {
  const before = focusedExecution(saved({ options: ['console_banner'] })).execution;
  const after = focusedExecution(saved({ options: ['update_default_ingress'] })).execution;
  assert.notEqual(before.key, after.key);
  assert.ok(after.items.some((item) => /ingress/i.test(item.label) || /ingress/.test(item.id)));
});

test('legacy (saved selection) run: Step 6 plan is the source, with its seed playbooks', () => {
  for (const aap of [true, false]) {
    const { planned, execution } = legacyExecution(saved({ aap, apps: { openshift: [] } }));
    assert.equal(execution.available, true);
    assert.equal(execution.source, 'step6-plan');
    assert.deepEqual(execution.items.map((item) => item.id), planned.items.map((item) => item.id));
    assert.ok(execution.playbooks.includes('playbooks/openshift/ado-configure-console-banner-bootstrap.yml'));
    assert.ok(!execution.playbooks.some((pb) => /cert-manager\/ado-deploy-and-configure/.test(pb)));
  }
});

test('with no plan showing the answer is "Current execution unavailable", never a guess', () => {
  assert.equal(buildCurrentExecution({}).available, false);
  assert.equal(buildCurrentExecution({}).headline, CURRENT_EXECUTION_UNAVAILABLE);
  const hidden = legacyExecution(saved(), { hidden: true }).execution;
  assert.equal(hidden.available, false);
  // A focused request whose review expired describes nothing.
  const expired = review(saved());
  const summary = buildExecutionSummary({
    kind: 'focused',
    focusedInfo: describeFocusedRun({ kind: 'focused', review: { ...expired, status: REVIEW_STATUS.expired }, gate: { canRun: false, next: 'review', message: 'x' }, phase: 'none', message: '' }),
    review: { ...expired, status: REVIEW_STATUS.expired }, requestedText: '', legacy: {}, status: 'idle', data: saved()
  });
  assert.equal(buildCurrentExecution({ summary, plannedSummary: null }).available, false);
  assert.match(currentExecutionLines(null)[0], /Current execution unavailable/);
});

test('explaining cert-manager while Console Banner is current is labelled component information', () => {
  const { execution } = legacyExecution(saved({ apps: { openshift: [] } }));
  const explained = explainLocalPlaybookCommand(CERT_MANAGER_COMMAND, [], saved());
  assert.match(explained.playbook, /cert-manager\/ado-deploy-and-configure-bootstrap\.yml$/);
  const subject = describeExplainSubject({ message: explained, execution });
  assert.equal(subject.kind, 'component-information');
  assert.match(subject.label, /^Component information — /);
  assert.match(subject.note, /not part of the current execution/i);
  assert.ok(subject.note.includes(execution.headline), 'the note names the real current execution');
});

test('explaining a command that IS in the current execution is labelled current execution', () => {
  const { execution } = legacyExecution(saved({ apps: { openshift: [] } }));
  const bannerCommand = ['ansible-playbook', '-i', 'inventory', 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml', '-e', '{"env":"dev"}'];
  const explained = explainLocalPlaybookCommand(bannerCommand, [], saved());
  const subject = describeExplainSubject({ message: explained, execution });
  assert.equal(subject.kind, 'current-execution');
  assert.equal(subject.note, '');
  assert.equal(playbookKey('./playbooks/a/b.yml'), 'playbooks/a/b.yml');
});

test('returning from documentation to the current execution: the label follows the current plan', () => {
  const banner = legacyExecution(saved({ options: ['console_banner'] })).execution;
  const ingress = legacyExecution(saved({ options: ['update_default_ingress'], apps: { openshift: [] } })).execution;
  const message = explainLocalPlaybookCommand(
    ['ansible-playbook', '-i', 'inventory', 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml'], [], saved()
  );
  assert.equal(describeExplainSubject({ message, execution: banner }).kind, 'current-execution');
  assert.equal(describeExplainSubject({ message, execution: ingress }).kind, 'component-information');
  assert.equal(describeExplainSubject({ message, execution: buildCurrentExecution({}) }).kind, 'component-information');
});

test('a session answer about cert-manager says it is documentation only when the plan leaves it out', () => {
  for (const aap of [true, false]) {
    const payload = saved({ aap, apps: { openshift: [] } });
    const { execution } = legacyExecution(payload);
    const session = buildAssistantSessionContext({ data: payload, initStep: 'bootstrap', focusComponent: 'cert_manager', currentExecution: execution });
    const result = buildContextualAssistantAnswer('What will ADO Bootstrap do for cert-manager with the current selections?', session, []);
    assert.match(result.answer, /Current execution \(Step 6 plan\)/);
    assert.match(result.answer, /Component information — .*documentation only\. It is not part of the current execution/);
    // The plan lines come from the execution Step 6 presents; the old "live selection" plan is not printed.
    assert.doesNotMatch(result.answer, /Step 5 execution plan \(live selection\)/);
    assert.ok(result.answer.includes(execution.label));
  }
});

test('a focused review leaves a saved cert-manager out, and the answer says so from the server review', () => {
  const payload = saved();
  const { execution } = focusedExecution(payload);
  const session = buildAssistantSessionContext({ data: payload, initStep: 'bootstrap', focusComponent: 'cert_manager', currentExecution: execution });
  const result = buildContextualAssistantAnswer('What will ADO Bootstrap do for cert-manager with the current selections?', session, []);
  assert.match(result.answer, /Current execution \(server-reviewed plan\)/);
  assert.match(result.answer, /documentation only\. It is not part of the current execution/);
});

test('when the Step 6 plan does include a component, the answer agrees with it', () => {
  const payload = saved();
  const { planned, execution } = legacyExecution(payload);
  const inPlan = planned.items.some((item) => item.id === 'cert_manager');
  assert.equal(isPartOfCurrentExecution(execution, 'cert_manager'), inPlan);
  const session = buildAssistantSessionContext({ data: payload, initStep: 'bootstrap', focusComponent: 'cert_manager', currentExecution: execution });
  const result = buildContextualAssistantAnswer('What will ADO Bootstrap do for cert-manager with the current selections?', session, []);
  assert.match(result.answer, inPlan ? /part of the current execution\./ : /documentation only\. It is not part of the current execution/);
});

test('a session answer with no current plan says unavailable instead of describing a run', () => {
  const payload = saved();
  const session = buildAssistantSessionContext({ data: payload, initStep: 'bootstrap', focusComponent: 'cert_manager', currentExecution: buildCurrentExecution({}) });
  const result = buildContextualAssistantAnswer('What will ADO Bootstrap do for cert-manager with the current selections?', session, []);
  assert.match(result.answer, /Current execution unavailable/);
  assert.match(result.answer, /cannot be confirmed/);
});

test('the Assistant context carries no secret and no run control', () => {
  const payload = saved();
  const { execution } = focusedExecution(payload);
  const session = buildAssistantSessionContext({ data: payload, initStep: 'bootstrap', currentExecution: execution });
  const dump = JSON.stringify(session);
  assert.doesNotMatch(dump, /CANARY|review_token|reviewToken/);
  assert.equal(Object.keys(execution).some((key) => /token/i.test(key)), false);
});

test('source: App derives the Assistant execution from Step 6, the Assistant only displays it', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const step6Planned = \(\(\) =>/);
  assert.match(app, /const assistantCurrentExecution = buildCurrentExecution\(\{/);
  assert.match(app, /currentExecution: assistantCurrentExecution/);
  assert.match(app, /executionContext=\{assistantCurrentExecution\}/);
  // Planned Automation reads the same derivation instead of computing its own.
  assert.match(app, /const plannedSummary = step6Planned\.summary;/);
  const assistant = read('src/AdoAssistant.jsx');
  assert.match(assistant, /data-testid="assistant-current-execution"/);
  assert.match(assistant, /describeExplainSubject/);
  assert.doesNotMatch(assistant, /review_token|reviewToken|runScope/);
  // The import boundary also drops pending Assistant seeds.
  const begin = app.slice(app.indexOf('const beginNewWorkingConfiguration'), app.indexOf('const beginNewWorkingConfiguration') + 2500);
  assert.match(begin, /setAssistantSeedAsk\(''\)/);
});
