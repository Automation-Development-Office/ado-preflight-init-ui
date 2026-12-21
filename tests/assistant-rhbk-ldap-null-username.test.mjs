import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

const QUESTION = 'RHBK LDAP users fail import with null username after federation succeeded';

test('Ask finds the null username mapper entry and answers a follow-up', () => {
  const first = answerQuestion(QUESTION, documents, []);
  assert.equal(first.topic, 'rhbk-ldap-null-username-default-mappers');
  assert.match(first.documents[0].path, /rhbk-ldap-null-username-default-mappers\.md$/);
  assert.match(first.answer, /remove_unspecified_mappers|username mapper|null username/i);
  const history = [{ question: QUESTION, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification|username|failed/i);
});
