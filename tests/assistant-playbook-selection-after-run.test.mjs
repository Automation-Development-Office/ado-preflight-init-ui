/**
 * Ask retrieval for Without AAP playbook selection after a run.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

const QUESTION = 'Generated Playbooks stayed collapsed after the run';

test('Ask finds the post-run playbook selection entry and answers a follow-up', () => {
  const first = answerQuestion(QUESTION, documents, []);
  assert.equal(first.topic, 'without-aap-playbook-selection-after-run');
  assert.match(first.documents[0].path, /without-aap-playbook-selection-after-run\.md$/);
  const history = [{ question: QUESTION, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification/);
});
