import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

test('Ask finds GitLab object storage and TLS troubleshooting entries', () => {
  const storage = answerQuestion(
    'GitLab chart 10.x needs object storage from an existing S3-compatible service. A persistent volume StorageClass does not replace S3',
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

  for (const question of [
    'GitLab object storage bucket check failed for https://s3.example.test',
    'Chart 10.7.0 needs object storage. Set gitlab_install_object_storage_mode to dedicated or external.'
  ]) {
    assert.equal(answerQuestion(question, documents, []).topic, storage.topic, question);
  }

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

test('Ask finds GitLab operator version guidance', () => {
  const question = 'GitLab Operator 2.11.3 already exists. ADO does not upgrade or downgrade an existing operator.';
  const first = answerQuestion(question, documents, []);
  assert.equal(first.topic, 'gitlab-operator-version');
  const follow = answerQuestion('How do I verify it?', documents, [{ question, topic: first.topic, answer: first.answer }]);
  assert.equal(follow.topic, first.topic);
  assert.equal(answerQuestion('How do I pin a GitLab Operator version?', documents, []).topic, first.topic);
});

test('Ask finds GitLab installation check guidance', () => {
  const question = 'External PostgreSQL is 15.4, but GitLab 19.x (chart 10.6.5) supports 17.x through 18.x. Provide a compatible server. ADO does not upgrade or migrate databases.';
  const first = answerQuestion(question, documents, []);
  assert.equal(first.topic, 'gitlab-install-checks');
  const follow = answerQuestion('How do I verify it?', documents, [{ question, topic: first.topic, answer: first.answer }]);
  assert.equal(follow.topic, first.topic);
});

test('Ask finds GitLab unhealthy node and existing storage guidance', () => {
  const question = 'OpenShift infrastructure is not ready. These GitLab pods are on NotReady or unreachable nodes';
  const first = answerQuestion(question, documents, []);
  assert.equal(first.topic, 'gitlab-unhealthy-nodes');
  const follow = answerQuestion('How do I verify it?', documents, [{ question, topic: first.topic, answer: first.answer }]);
  assert.equal(follow.topic, first.topic);
  assert.equal(answerQuestion('The installed GitLab is missing object storage Secret gitlab-object-storage', documents, []).topic, 'gitlab-object-storage-required');
});

test('Ask finds Gitaly storage, existing PostgreSQL, and Gateway API guidance', () => {
  for (const [question, topic] of [
    ['StorageClass shared uses NFS provisioner nfs.csi.k8s.io. GitLab does not support Gitaly on NFS.', 'gitlab-gitaly-storage'],
    ['Gitaly storage unsupported', 'gitlab-gitaly-storage'],
    ['How do I allow NFS for Gitaly?', 'gitlab-gitaly-storage'],
    ['Explain Allow NFS for Gitaly in ADO Preflight', 'gitlab-gitaly-storage'],
    ['Can I use NFS for GitLab?', 'gitlab-gitaly-storage'],
    ['Using NFS StorageClass shared (nfs.csi.k8s.io) for Gitaly because gitlab_install_allow_unsupported_nfs is enabled. GitLab does not support Gitaly on NFS.', 'gitlab-gitaly-storage'],
    ['Unsupported Gitaly storage. The cluster default storage class shared uses NFS (nfs.csi.k8s.io), which GitLab does not support for Gitaly.', 'gitlab-gitaly-storage'],
    ['Existing PostgreSQL gitlab-postgresql is version 15, but GitLab 19.x (chart 10.7.0) supports PostgreSQL 17.x through 18.x. Upgrade or replace the database outside ADO, then rerun.', 'gitlab-install-checks'],
    ['GitLab object storage (Rails and Workhorse) has no supported way to skip certificate verification and still verifies the S3 certificate.', 'gitlab-s3-tls'],
    ['GitLab object storage (Rails and Workhorse) cannot skip certificate verification and still checks the S3 certificate.', 'gitlab-s3-tls'],
    ['Replacing GitLab object storage is not allowed. GitLab is running (phase Running) and may hold data.', 'gitlab-s3-replacement'],
    ['Replacement object storage was entered but not authorized.', 'gitlab-s3-replacement'],
    ['GitLab is stuck with an EnvoyProxy error', 'gitlab-route-tls']
  ]) {
    const first = answerQuestion(question, documents, []);
    assert.equal(first.topic, topic, question);
    const follow = answerQuestion('How do I verify it?', documents, [{ question, topic: first.topic, answer: first.answer }]);
    assert.equal(follow.topic, topic, question);
  }
});

test('Ask finds GitLab migration and PostgreSQL tuning guidance', () => {
  for (const question of [
    'GitLab database migration failed in gitlab-system. Migration Job gitlab-migrations-abc1234 failed 3 attempts and is still retrying.',
    'psql:/srv/gitlab/db/structure.sql:59105: ERROR:  out of shared memory HINT:  You might need to increase "max_locks_per_transaction".',
    'How do I retry a failed GitLab migration?',
    'What PostgreSQL tuning does GitLab need?',
    'How does ADO tune PostgreSQL for GitLab?'
  ]) {
    const first = answerQuestion(question, documents, []);
    assert.equal(first.topic, 'gitlab-postgres-tuning-migrations', question);
    const follow = answerQuestion('How do I verify it?', documents, [{ question, topic: first.topic, answer: first.answer }]);
    assert.equal(follow.topic, first.topic, question);
  }
});
