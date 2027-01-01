import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const { documents } = JSON.parse(read('public/assistant-knowledge.json'));

test('Ask retrieves bulk VM list troubleshooting and a follow-up', () => {
  const result = answerQuestion(
    'Bulk VM provisioning refused this run because of a duplicate VM name',
    documents,
    []
  );
  assert.equal(result.topic, 'openshift-virt-bulk-list-invalid');
  assert.match(result.answer, /reviewed list/);
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'Bulk VM provisioning refused this run because of a duplicate VM name',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'openshift-virt-bulk-list-invalid');
  assert.match(follow.answer, /unique names/);
});
