/**
 * Regression: bootstrap logs / diagnostic text must never expose vault passwords,
 * tokens, or other secrets — while structured redaction still leaves real values
 * available for on-disk Ansible consumption (tested separately as identity).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  redactSecrets,
  formatPreflightJsonForLog,
  redactSecretsForLog
} = require('../log-redact.js');
const { redactSecretsForLog: fromGitUsername } = require('../git-username.js');

const SAMPLE = {
  environment: 'fbvgen',
  components: ['openshift'],
  component_apps: { openshift: ['grafana', 'cert_manager'] },
  aap: {
    enabled: false,
    git_url: 'file:///tmp/fbv-gen-test.git',
    vault_password: 'synth-vault-pass-fbv',
    oauth_token: 'Bearer eyJ.fake.token',
    admin_password: 'synth-admin-pass'
  },
  git: { auto_push: false, token: 'glpat-PHASE3FAKE' },
  openshift: { token: 'synth-oc-token', api_host: 'https://api.fbv.test:6443' },
  component_config: {
    grafana: { admin_password: 'synth-grafana-pass', hostname: 'grafana.apps.fbv.test' }
  },
  machine_credential: { ssh_private_key: '-----BEGIN OPENSSH PRIVATE KEY-----\nfake\n-----END OPENSSH PRIVATE KEY-----' }
};

const SECRET_NEEDLES = [
  'synth-vault-pass-fbv',
  'synth-admin-pass',
  'Bearer eyJ.fake.token',
  'glpat-PHASE3FAKE',
  'synth-oc-token',
  'synth-grafana-pass',
  'BEGIN OPENSSH PRIVATE KEY'
];

test('redactSecrets removes sensitive values but keeps non-secrets', () => {
  const redacted = redactSecrets(SAMPLE);
  assert.equal(redacted.environment, 'fbvgen');
  assert.equal(redacted.aap.git_url, 'file:///tmp/fbv-gen-test.git');
  assert.equal(redacted.component_config.grafana.hostname, 'grafana.apps.fbv.test');
  assert.equal(redacted.aap.vault_password, '[redacted]');
  assert.equal(redacted.aap.oauth_token, '[redacted]');
  assert.equal(redacted.git.token, '[redacted]');
  assert.equal(redacted.openshift.token, '[redacted]');
  assert.equal(redacted.component_config.grafana.admin_password, '[redacted]');
  assert.equal(redacted.machine_credential.ssh_private_key, '[redacted]');
  // Source object unchanged (Ansible still gets real values from the original).
  assert.equal(SAMPLE.aap.vault_password, 'synth-vault-pass-fbv');
});

test('formatPreflightJsonForLog never embeds live secrets', () => {
  const text = formatPreflightJsonForLog(SAMPLE);
  for (const needle of SECRET_NEEDLES) {
    assert.equal(text.includes(needle), false, `leaked ${needle}`);
  }
  assert.match(text, /"vault_password": "\[redacted\]"/);
  assert.match(text, /"environment": "fbvgen"/);
});

test('redactSecretsForLog covers vault_password JSON dump (former cat leak)', () => {
  const raw = [
    '=== Effective preflight JSON ===',
    JSON.stringify(SAMPLE, null, 2),
    'vault_password: synth-vault-pass-fbv',
    'Authorization: Bearer eyJ.fake.token',
    'https://oauth2:glpat-PHASE3FAKE@gitlab.example.test/group/repo.git'
  ].join('\n');
  const logged = redactSecretsForLog(raw);
  for (const needle of SECRET_NEEDLES) {
    assert.equal(logged.includes(needle), false, `stream leaked ${needle}`);
  }
  assert.match(logged, /vault_password": "\[redacted\]"/);
  assert.match(logged, /Authorization: Bearer \*\*\*/);
  assert.match(logged, /:\/\/\*\*\*:\*\*\*@/);
});

test('git-username re-exports the shared redactSecretsForLog', () => {
  assert.equal(fromGitUsername, redactSecretsForLog);
  const logged = fromGitUsername('"vault_password": "should-not-appear"');
  assert.equal(logged.includes('should-not-appear'), false);
});

test('failed-path style RESULT append text stays free of nested secrets when redacted first', () => {
  const failureDump = {
    status: 'failed',
    exitCode: 2,
    error: 'Collection install failed',
    normalizedPayload: redactSecrets(SAMPLE)
  };
  const text = redactSecretsForLog(JSON.stringify(failureDump, null, 2));
  for (const needle of SECRET_NEEDLES) {
    assert.equal(text.includes(needle), false, `failure dump leaked ${needle}`);
  }
});
