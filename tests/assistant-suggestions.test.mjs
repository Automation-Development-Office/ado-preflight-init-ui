import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';
import { answerWithoutBundle, requestAssistantAnswer, localAdoSearchProvider } from '../src/assistantAnswerProvider.mjs';
import { suggestionAction, suggestTopics } from '../src/assistantSuggestions.mjs';
import { navigationStep } from '../src/assistantActions.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));
const guides = [
  { id: 'aap', label: 'Install AAP on OpenShift', ask: 'How do I install AAP on OpenShift?' },
  { id: 'local', label: 'Not using AAP', ask: 'Show me how to use Not using AAP' }
];

test('suggestions stay at five and prefer the role name', () => {
  const matches = suggestTopics(documents, 'install_aap', guides);
  assert.ok(matches.length > 0);
  assert.ok(matches.length <= 5);
  assert.equal(matches[0].kind, 'role');
  assert.equal(matches[0].ask, 'infra.automation_development_office.install_aap');
});

test('suggestions use troubleshooting topics before document headings', () => {
  const matches = suggestTopics(documents, 'inventory timeout', guides);
  assert.ok(matches.length > 0);
  assert.ok(matches.length <= 5);
  assert.equal(matches[0].kind, 'troubleshooting');
});

test('a word that appears only in a README body is not suggested', () => {
  const docs = [{
    path: 'infra.automation_development_office/roles/example_role/README.md',
    text: '# Example role\n\nThe body mentions zzuniqueword but the title does not.\n'
  }];
  assert.deepEqual(suggestTopics(docs, 'zzuniqueword', []), []);
  const titled = suggestTopics(docs, 'example role', []);
  assert.equal(titled.length, 1);
  assert.equal(titled[0].kind, 'role');
});

test('a missing bundle refuses instead of inventing an answer, and walkthroughs still open', () => {
  const missed = answerWithoutBundle('who won the baseball championship');
  assert.equal(missed.kind, 'unavailable');
  assert.equal(missed.documents.length, 0);
  assert.match(missed.answer, /did not load/);
  assert.match(missed.answer, /not a search miss/);
  const guide = answerWithoutBundle('Show me how to use Not using AAP');
  assert.equal(guide.guide, 'local');
  assert.equal(guide.documents.length, 0);
  assert.equal(localAdoSearchProvider({ question: 'install grafana', documents: null, history: [] }).kind, 'unavailable');
});

test('Install offers the AAP walkthrough ahead of documentation', () => {
  const matches = suggestTopics(documents, 'Install', guides);
  assert.ok(matches.length > 0);
  assert.ok(matches.length <= 5);
  assert.equal(matches[0].kind, 'guide');
  assert.equal(matches[0].id, 'aap');
  assert.equal(matches[0].detail, 'Walkthrough');
  assert.equal(suggestionAction(matches[0]).type, 'walkthrough');
  assert.equal(suggestionAction(matches[0]).ask, 'How do I install AAP on OpenShift?');
  const docs = matches.find(item => item.kind === 'role' || item.kind === 'doc');
  if (docs) assert.equal(suggestionAction(docs).type, 'documentation');
  const trouble = matches.find(item => item.kind === 'troubleshooting');
  if (trouble) assert.equal(suggestionAction(trouble).type, 'troubleshooting');
});

test('selecting the AAP walkthrough ask starts the existing guide', () => {
  const result = answerQuestion('How do I install AAP on OpenShift?', documents, []);
  assert.equal(result.kind, 'guide');
  assert.equal(result.guide, 'aap');
});

test('git tls is a troubleshooting entry and the commands follow-up stays on that topic', () => {
  const first = answerQuestion('git tls', documents, []);
  assert.equal(first.kind, 'documented');
  assert.match(first.answer, /Problem/);
  assert.match(first.answer, /\*\*|`/);
  const commands = answerQuestion('show me the commands', documents, [{ topic: first.topic, question: 'git tls', answer: first.answer }]);
  assert.match(commands.answer, /[Cc]ommand/);
  assert.equal(navigationStep('show me the commands'), '');
  assert.equal(navigationStep('show me where to configure Git'), 'git');
  assert.equal(navigationStep('Give me the commands'), '');
});

test('the chat provider returns the same local-search answer', async () => {
  const input = {
    question: 'How do I install AAP on OpenShift?',
    documents,
    history: []
  };
  const direct = answerQuestion(input.question, input.documents, input.history);
  const through = await requestAssistantAnswer(input);
  assert.equal(through.guide, 'aap');
  assert.equal(through.answer, direct.answer);
  assert.equal(localAdoSearchProvider(input).kind, direct.kind);
  const miss = await requestAssistantAnswer({
    question: 'who won the baseball championship',
    documents,
    history: []
  });
  assert.equal(miss.documents.length, 0);
  assert.match(miss.answer, /will not invent/i);
});
