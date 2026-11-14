import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GIT_CONNECTION_STATUS,
  buildGitDiagnostics,
  gitConnectionHint,
  gitConnectionLabel
} from '../src/gitToolsStatus.mjs';

test('connection labels never claim healthy before a check', () => {
  assert.equal(gitConnectionLabel(GIT_CONNECTION_STATUS.not_tested), 'Not tested');
  assert.match(gitConnectionHint(GIT_CONNECTION_STATUS.not_tested), /Test Connection/i);
  assert.equal(gitConnectionLabel(GIT_CONNECTION_STATUS.connected), 'Connected');
  assert.equal(gitConnectionLabel(GIT_CONNECTION_STATUS.failed), 'Failed');
});

test('diagnostics redact credentials and keep host only', () => {
  const diag = buildGitDiagnostics({
    scm_tool: 'gitlab',
    aap: {
      git_url: 'https://gitlab.example.com/group/bootstrap.git',
      git_branch: 'main',
      vault_password: 'super-secret'
    },
    git: { username: 'ci', token: 'glpat-SECRET', auto_push: true, skip_tls_verify: false }
  });
  const text = diag.lines.join('\n');
  assert.ok(text.includes('gitlab.example.com'));
  assert.ok(!text.includes('glpat-SECRET'));
  assert.ok(!text.includes('super-secret'));
  assert.ok(text.includes('Token set: yes'));
  assert.ok(text.includes('Vault password set: yes'));
  assert.match(text, /\/api\/git\/test/i);
  assert.match(text, /Publish after Bootstrap/i);
  assert.equal(diag.hasSecretsInOutput, false);
});

test('diagnostics call out scrubbed token placeholders', () => {
  const diag = buildGitDiagnostics({
    scm_tool: 'github',
    aap: { git_url: 'https://github.com/example/repo.git', git_branch: 'main' },
    git: { token: '[redacted]', skip_tls_verify: true }
  });
  const text = diag.lines.join('\n');
  assert.match(text, /Token set: placeholder/);
  assert.ok(!text.includes('[redacted]'));
});
