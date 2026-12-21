import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

const QUESTION = 'RHBK Group Mapper shows Claim Name and Client Mappers has no target client';

test('Ask finds the RHBK mapper hierarchy entry and answers a follow-up', () => {
  const first = answerQuestion(QUESTION, documents, []);
  assert.equal(first.topic, 'rhbk-ldap-group-mapping-and-token-mappers');
  assert.match(first.documents[0].path, /rhbk-ldap-group-mapping-and-token-mappers\.md$/);
  const history = [{ question: QUESTION, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification|ldap_group_config|application_token_mappers/i);
});
