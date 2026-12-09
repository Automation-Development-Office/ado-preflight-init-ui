/**
 * Ask finds the O4.4 ACM readiness troubleshooting entry, and answers a follow-up.
 * Retrieval is the local documentation search only. It is not a language model.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));
const TOPIC = 'acm-readiness-hub-not-verified';

for (const question of [
  'AutoShift ACM readiness shows hub rows Not read, press Check hub',
  'The AutoShift readiness says the hub check is older than 15 minutes. What do I do?',
  'Why does the ACM readiness handoff say Needs external action and only the values are Ready?'
]) {
  test(`Ask finds ${TOPIC} and answers a follow-up (${question.slice(0, 40)}...)`, () => {
    const first = answerQuestion(question, documents, []);
    assert.equal(first.topic, TOPIC);
    const history = [{ question, topic: first.topic, answer: first.answer }];
    const verify = answerQuestion('How do I verify it?', documents, history);
    assert.equal(verify.topic, TOPIC);
    assert.match(verify.answer, /Verification/);
  });
}

test('the entry is in the bundle and holds no secret or live value', () => {
  const doc = documents.find((d) => d.path.endsWith(`${TOPIC}.md`));
  assert.ok(doc, 'the entry is in the bundle');
  const text = doc.text || doc.content || '';
  assert.doesNotMatch(text, /BEGIN [A-Z ]*PRIVATE KEY|"auths"|sha256~|ghp_|glpat-/);
});
