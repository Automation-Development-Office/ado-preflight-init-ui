import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

test('Ask finds GitLab object storage and TLS troubleshooting entries', () => {
  const storage = answerQuestion(
    'Chart 10.7.0 needs object storage. Set gitlab_install_object_storage_mode to dedicated or external.',
    documents,
    []
  );
  assert.equal(storage.topic, 'gitlab-object-storage-required');
  const storageFollow = answerQuestion('How do I verify it?', documents, [{
    question: 'Chart 10.7.0 needs object storage',
    topic: storage.topic,
    answer: storage.answer
  }]);
  assert.equal(storageFollow.topic, storage.topic);

  const tls = answerQuestion(
    'GitLab Route for gitlab.apps.example.test is missing or does not terminate TLS',
    documents,
    []
  );
  assert.equal(tls.topic, 'gitlab-route-tls');
  const tlsFollow = answerQuestion('How do I verify it?', documents, [{
    question: 'route tls',
    topic: tls.topic,
    answer: tls.answer
  }]);
  assert.equal(tlsFollow.topic, tls.topic);
});
