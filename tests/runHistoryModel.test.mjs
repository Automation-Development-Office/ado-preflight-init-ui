import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLatestExecutionModel } from '../src/runHistoryModel.mjs';

test('idle: no result, no logs, no explain seed', () => {
  const m = buildLatestExecutionModel({ bootstrapStatus: 'idle', deployStatus: 'idle', preview: '', events: '' });
  assert.equal(m.mode, 'idle');
  assert.equal(m.title, 'Latest execution');
  assert.match(m.subtitle, /Run History|retained jobs/i);
  assert.equal(m.summary.statusLabel, 'Idle');
  assert.deepEqual(m.automation, []);
  assert.deepEqual(m.artifacts, []);
  assert.equal(m.hasLogs, false);
  assert.equal(m.hasEvents, false);
  assert.equal(m.explainSeed, '');
});

test('running: reflects status and falls back to form selection', () => {
  const m = buildLatestExecutionModel({
    bootstrapStatus: 'running',
    preview: 'PLAY [x]',
    events: 'started',
    formData: { environment: 'dev', openshift: { apps_domain: 'apps.example.com' }, component_apps: { openshift: ['grafana', 'rhbk'] } }
  });
  assert.equal(m.mode, 'running');
  assert.equal(m.summary.environment, 'dev');
  assert.equal(m.summary.domain, 'apps.example.com');
  assert.deepEqual(m.automation, ['grafana', 'rhbk']);
  assert.equal(m.hasLogs, true);
  assert.equal(m.hasEvents, true);
  assert.equal(m.explainSeed, '');
});

test('complete: uses selectedComponentApps and artifacts from result', () => {
  const m = buildLatestExecutionModel({
    bootstrapStatus: 'complete',
    bootstrapRuntime: '2m 5s',
    bootstrapResult: {
      status: 'complete',
      exitCode: 0,
      selectedComponentApps: ['grafana', 'quay'],
      repoDir: '/workspace/bootstrap-sample',
      preflightFile: 'ado-preflight-dev.json',
      bootstrapRecap: '=== ADO Recap ===\nComponents: grafana, quay'
    },
    formData: { component_apps: { openshift: ['acs'] } }
  });
  assert.equal(m.mode, 'complete');
  assert.deepEqual(m.automation, ['grafana', 'quay']);
  assert.equal(m.summary.duration, '2m 5s');
  assert.match(m.recapText, /ADO Recap/);
  assert.deepEqual(m.artifacts, [
    { label: 'Bootstrap repo', value: '/workspace/bootstrap-sample' },
    { label: 'Bootstrap input file', value: 'ado-preflight-dev.json' }
  ]);
  assert.match(m.title, /Bootstrap ·/);
  assert.match(m.summary.friendlyLabel, /Bootstrap ·/);
  assert.equal(m.explainSeed, '');
});

test('interrupted: distinct from failed; no Bootstrap Failed label', () => {
  const m = buildLatestExecutionModel({
    bootstrapStatus: 'interrupted',
    preview: '',
    events: '',
    bootstrapResult: {
      status: 'interrupted',
      error: 'Interrupted — server run state lost'
    }
  });
  assert.equal(m.mode, 'interrupted');
  assert.match(m.summary.statusLabel, /Interrupted/i);
  assert.doesNotMatch(m.summary.statusLabel, /^Failed$/);
});

test('failed: explainSeed is redacted and recap masks secrets', () => {
  const m = buildLatestExecutionModel({
    bootstrapStatus: 'failed',
    preview: [
      'TASK [login]',
      'fatal: [localhost]: FAILED! => {"msg": "auth failed", "password": "hunter2"}',
      'api_token=abc123XYZ',
      'Authorization: Bearer eyJhbGciOi.payload.sig'
    ].join('\n'),
    bootstrapResult: {
      status: 'failed',
      exitCode: 2,
      gitToken: 'glpat-secret',
      bootstrapRecap: 'admin_password: s3cret\nresult: failed'
    }
  });
  assert.equal(m.mode, 'failed');
  assert.ok(m.explainSeed.length > 0);
  // The reason is now the decoded msg ("auth failed"); the password field never reaches the seed.
  assert.match(m.explainSeed, /Failure: auth failed/);
  assert.doesNotMatch(m.explainSeed, /hunter2|abc123XYZ|eyJhbGciOi/);
  assert.doesNotMatch(m.recapText, /s3cret/);
  assert.match(m.recapText, /\[redacted\]/);
});
