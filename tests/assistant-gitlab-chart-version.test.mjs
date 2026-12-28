/**
 * Ask retrieval for GitLab chart version discovery.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

const QUESTION = 'chart version 10.3.2 not supported; please use one of the following';

test('Ask finds the GitLab chart version entry and answers a follow-up', () => {
  const first = answerQuestion(QUESTION, documents, []);
  assert.equal(first.topic, 'gitlab-chart-version-unsupported');
  assert.match(first.documents[0].path, /gitlab-chart-version-unsupported\.md$/);
  assert.match(first.answer, /Discover Versions|automatic discovery|does not guess/i);
  const history = [{ question: QUESTION, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification|Discover Versions|supported/i);
});
