/**
 * Mandatory Assistant retrieval acceptance for TLS-001 / TLS-002 / TLS-003.
 * Uses the real offline answerQuestion path against public/assistant-knowledge.json.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(
  readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url))
);

function topic(question) {
  return answerQuestion(question, documents, []).topic;
}

function assertTopicIn(question, allowed, label = question) {
  const got = topic(question);
  assert.ok(
    allowed.includes(got),
    `${label}\n  expected one of: ${allowed.join(', ')}\n  got: ${got}`
  );
}

test('bundle indexes TLS-001, TLS-002, TLS-003, and tls-layers', () => {
  for (const id of ['tls-001', 'tls-002', 'tls-003', 'tls-layers']) {
    const doc = documents.find((d) => {
      const text = d.text || '';
      return new RegExp(`^id:\\s*${id}\\s*$`, 'm').test(text);
    });
    assert.ok(doc, `${id} must be in the assistant bundle`);
    assert.doesNotMatch(
      doc.text || '',
      /BEGIN [A-Z ]*PRIVATE KEY|MIIB[A-Za-z0-9+/]{40,}|Bearer [A-Za-z0-9._-]{20,}|oauth_token|admin_password/
    );
  }
});

test('1 ImagePullBackOff → TLS-003', () => {
  assert.equal(topic('ImagePullBackOff'), 'tls-003');
});

test('2 Receptor detail Error creating pod → TLS-003', () => {
  assert.equal(
    topic('Receptor detail: Error creating pod: container failed to start, ImagePullBackOff'),
    'tls-003'
  );
});

test('3 x509 certificate signed by unknown authority → TLS-003', () => {
  assert.equal(topic('x509: certificate signed by unknown authority'), 'tls-003');
});

test('4 AAP cannot pull my execution environment → TLS-003', () => {
  assert.equal(topic('AAP cannot pull my execution environment'), 'tls-003');
});

test('5 Skopeo pushed successfully but AAP job will not start → TLS-003', () => {
  assert.equal(
    topic("Skopeo pushed successfully but my AAP job won't start"),
    'tls-003'
  );
});

test('6 GIT_SSL_NO_VERIFY → TLS-001', () => {
  assert.equal(topic('GIT_SSL_NO_VERIFY'), 'tls-001');
});

test('7 GitLab project sync self-signed certificate → TLS-001', () => {
  assertTopicIn(
    'GitLab project sync self-signed certificate',
    ['tls-001', 'tls-layers']
  );
});

test('8 Preflight can clone Git but AAP cannot → TLS-001', () => {
  assert.equal(topic('Preflight can clone Git but AAP cannot'), 'tls-001');
});

test('9 Ignore Ansible Galaxy SSL Certificate Verification → TLS-002', () => {
  assert.equal(
    topic('Ignore Ansible Galaxy SSL Certificate Verification'),
    'tls-002'
  );
});

test('10 GALAXY_IGNORE_CERTS → TLS-002', () => {
  assert.equal(topic('GALAXY_IGNORE_CERTS'), 'tls-002');
});

test('11 ansible-galaxy CERTIFICATE_VERIFY_FAILED → TLS-002', () => {
  assert.equal(topic('ansible-galaxy CERTIFICATE_VERIFY_FAILED'), 'tls-002');
});

test('12 Where do I configure Controller Git SSL? → TLS-001 or layers', () => {
  assertTopicIn(
    'Where do I configure Controller Git SSL?',
    ['tls-001', 'tls-layers']
  );
});

test('13 How do I trust my internal Automation Hub certificate? → layers or Hub TLS entries', () => {
  assertTopicIn(
    'How do I trust my internal Automation Hub certificate?',
    ['tls-layers', 'tls-002', 'tls-003']
  );
});

test('14 ImagePullBackOff unauthorized → TLS-003 (diagnose; do not assume x509 alone)', () => {
  const result = answerQuestion('ImagePullBackOff unauthorized', documents, []);
  assert.equal(result.topic, 'tls-003');
  assert.match(result.answer, /unauthorized|authentication|credential/i);
  assert.match(result.answer, /x509|certificate|ImagePullBackOff/i);
});

test('15 Failed to resolve middleware_automation.keycloak dependencies → not TLS', () => {
  assert.equal(
    topic('Failed to resolve middleware_automation.keycloak dependencies'),
    'aap-galaxy-api-cache-stale'
  );
});

test('TLS-003 answer leads with diagnosis before lab insecure registry', () => {
  const result = answerQuestion(
    'Receptor detail: Error creating pod: container failed to start, ImagePullBackOff',
    documents,
    []
  );
  assert.equal(result.topic, 'tls-003');
  const lower = result.answer.toLowerCase();
  const caIdx = lower.indexOf('additionaltrustedca');
  const insecureIdx = lower.indexOf('insecureregistries');
  assert.ok(caIdx >= 0, 'secure CA path must appear in the answer');
  if (insecureIdx >= 0) {
    assert.ok(caIdx < insecureIdx, 'secure CA resolution must appear before insecure registry lab alternative');
  }
});
