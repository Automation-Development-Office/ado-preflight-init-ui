import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const { documents } = JSON.parse(read('public/assistant-knowledge.json'));

test('Ask retrieves Console plugins mapped to Console Banner and a follow-up', () => {
  const result = answerQuestion(
    'Bootstrap succeeds and creates the wrong job template for Console plugins',
    documents,
    []
  );
  assert.equal(result.topic, 'console-plugins-mapped-to-banner');
  assert.match(result.answer, /Console plugins/);
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'Bootstrap succeeds and creates the wrong job template for Console plugins',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'console-plugins-mapped-to-banner');
  assert.match(follow.answer, /Configure Console Plugins/);
});

test('Ask retrieves Console plugin discovery failure and a follow-up', () => {
  const result = answerQuestion(
    'Discover plugins failed with access denied for ConsolePlugin',
    documents,
    []
  );
  assert.equal(result.topic, 'console-plugins-discovery-failed');
  assert.match(result.answer, /Discover plugins/);
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'Discover plugins failed with access denied for ConsolePlugin',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'console-plugins-discovery-failed');
  assert.match(follow.answer, /actual ConsolePlugin names/);
});
