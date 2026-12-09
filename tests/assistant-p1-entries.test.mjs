import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

test('Run History empty after a rebuild routes to its entry, with a follow-up', () => {
  const q = 'Run History is empty after I rebuilt the container with restart_pod.sh. Why was the history lost?';
  const first = answerQuestion(q, documents, []);
  assert.equal(first.topic, 'run-history-lost-after-rebuild');
  const history = [{ question: q, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, 'run-history-lost-after-rebuild');
  assert.match(verify.answer, /Verification/);
});

test('a handle_error failure routes to the error-reporter entry, with a follow-up', () => {
  const q = 'Bootstrap failed. Failed task: handle_error | Show error and stop execution. Why does it not show the Python traceback?';
  const first = answerQuestion(q, documents, []);
  assert.equal(first.topic, 'async-error-reporter-failure-summary');
  const history = [{ question: q, topic: first.topic, answer: first.answer }];
  const commands = answerQuestion('Give me the commands.', documents, history);
  assert.equal(commands.topic, 'async-error-reporter-failure-summary');
  assert.match(commands.answer, /Commands from the documented entry/);
});
