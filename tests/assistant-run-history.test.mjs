/**
 * "What happened in the previous run?" must be answered from Run History, never from the closest
 * documentation page about a fixed defect, and never under the heading "Current execution".
 *
 * Reproduced on the live app: with zero retained runs the Assistant answered with the
 * "Launch Workflow disabled / earlier run's console presented as current" troubleshooting entry.
 *
 * Source only. No server, no run, no network (fetch is a stub).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { answerQuestion, HISTORICAL_ISSUE_LABEL } from '../src/assistantKnowledge.mjs';
import {
  buildRunHistoryAnswer, isRunHistoryQuestion, loadRunHistorySummary, summarizeRunHistory
} from '../src/assistantRunHistory.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));
const CANARY = 'CANARY-fake-run-secret';
const planned = { available: true, headline: 'Current execution — ADO Bootstrap: OpenShift Virt VM' };

const none = summarizeRunHistory({ runs: [], retained: 0 });
const one = summarizeRunHistory({
  retained: 3,
  runs: [{
    jobLabel: '#7', jobNumber: 7, status: 'Failed', environment: 'dev', title: 'ADO Bootstrap', startedAt: 1_764_000_000_000,
    duration: '5m 38s', config: { token: CANARY }, log: `password=${CANARY}`, result: { error: CANARY }
  }]
});

test('only questions about an earlier run are history questions', () => {
  for (const question of [
    'What happened in the previous run?', 'what was the last run', 'Did the last run fail?', 'did bootstrap succeed',
    'tell me about the earlier run', 'show the most recent bootstrap', 'What happened in the last bootstrap run',
    'previous run?', 'the last run', 'How did the previous run go?'
  ]) assert.equal(isRunHistoryQuestion(question), true, question);
  for (const question of [
    'What does Run History show?', 'How do I open Run History?', 'What will Bootstrap do for this run?',
    'why did cert-manager fail to deploy', 'how do I fix the inventory timeout', 'what is the current execution plan',
    'Launch Workflow is disabled', '', 'Launch Workflow is disabled and the earlier run console is shown as current',
    'the previous run console banner is shown as current in Step 6'
  ]) assert.equal(isRunHistoryQuestion(question), false, question);
});

test('zero retained runs: says so, offers no documentation and no troubleshooting text', () => {
  const answer = buildRunHistoryAnswer('What happened in the previous run?', { runHistory: none, currentExecution: planned });
  assert.equal(answer.kind, 'run-history');
  assert.match(answer.answer, /^No previous runs are retained\./);
  assert.deepEqual(answer.documents, []);
  assert.deepEqual(answer.commands, []);
  assert.doesNotMatch(answer.answer, /Likely cause|Resolution|Fixed in|Problem\b/);
  // The next plan is named as a plan, not as something that happened.
  assert.match(answer.answer, /planned next/i);
});

test('through the full answer path, the live question gets run history, not the past-defect entry', () => {
  const session = { runHistory: none, currentExecution: planned, wizardStep: 'execution' };
  const result = answerQuestion('What happened in the previous run?', documents, [], session);
  assert.equal(result.kind, 'run-history');
  assert.match(result.answer, /^No previous runs are retained\./);
  assert.equal(result.documents.length, 0);
  // Also without any session at all (Assistant opened before the wizard has state).
  const bare = answerQuestion('What happened in the previous run?', documents, [], null);
  assert.equal(bare.kind, 'run-history');
  assert.match(bare.answer, /could not be read/i);
  assert.doesNotMatch(bare.answer, /Likely cause|Resolution/);
});

test('retained runs: names the latest run as an earlier run, leaks nothing, keeps the plan separate', () => {
  const answer = buildRunHistoryAnswer('Did the last run fail?', { runHistory: one, currentExecution: planned });
  assert.match(answer.answer, /earlier run, not the current plan/);
  assert.match(answer.answer, /3 runs are retained/);
  assert.match(answer.answer, /#7 ADO Bootstrap/);
  assert.match(answer.answer, /Status: Failed/);
  assert.match(answer.answer, /Environment: dev/);
  assert.match(answer.answer, /Current plan \(not yet run\): Current execution — ADO Bootstrap: OpenShift Virt VM/);
  assert.doesNotMatch(JSON.stringify(answer), new RegExp(CANARY));
  assert.deepEqual(answer.documents, []);
});

test('summarizeRunHistory keeps text-only fields and drops everything else', () => {
  assert.deepEqual(Object.keys(one.latest).sort(), ['duration', 'environment', 'job', 'startedAt', 'status', 'title']);
  assert.doesNotMatch(JSON.stringify(one), new RegExp(CANARY));
  assert.deepEqual(summarizeRunHistory(null), { known: false });
  assert.deepEqual(summarizeRunHistory({ runs: 'x' }), { known: false });
  assert.equal(summarizeRunHistory({ runs: [], retained: 0 }).retained, 0);
});

test('an unreadable Run History is reported, not guessed', async () => {
  assert.deepEqual(await loadRunHistorySummary(async () => { throw new Error('offline'); }), { known: false });
  assert.deepEqual(await loadRunHistorySummary(async () => ({ ok: false })), { known: false });
  const ok = await loadRunHistorySummary(async () => ({ ok: true, json: async () => ({ runs: [], retained: 0 }) }));
  assert.deepEqual(ok, { known: true, retained: 0, latest: null });
  const answer = buildRunHistoryAnswer('what happened in the previous run', { runHistory: { known: false } });
  assert.match(answer.answer, /could not be read/i);
  assert.doesNotMatch(answer.answer, /No previous runs are retained/);
});

test('documentation about a fixed problem is labelled Historical / documented issue', () => {
  const result = answerQuestion('Why is Launch Workflow disabled after a focused Hub run?', documents, [], null);
  assert.equal(result.kind, 'documented');
  assert.equal(result.label, HISTORICAL_ISSUE_LABEL);
  assert.equal(result.historical, true);
  assert.equal(HISTORICAL_ISSUE_LABEL, 'Historical / documented issue');
});

test('the current-plan answers are not labelled historical', () => {
  const session = {
    wizardStep: 'execution', environment: 'dev', domain: 'example.test', platforms: [], selectedComponents: [],
    readiness: {}, componentConfigs: {}, executionMode: { label: 'Live Bootstrap (Using AAP)', generates: true },
    currentExecution: { available: true, source: 'step6-plan', label: 'ADO Bootstrap', items: [{ id: 'openshift_virt', label: 'OpenShift Virt VM' }], excluded: [], playbooks: [], key: 'k', headline: planned.headline },
    runHistory: none
  };
  const result = answerQuestion('What will Bootstrap do for this run?', documents, [], session);
  assert.equal(result.contextual, true);
  assert.equal(result.label, undefined);
  assert.equal(result.historical, undefined);
  assert.match(result.answer, /Current execution \(Step 6 plan\): ADO Bootstrap/);
});
