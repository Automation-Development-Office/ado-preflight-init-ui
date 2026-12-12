import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPlaybookRecapRows,
  parsePlaybookRecapResults
} from '../src/playbookRecapResults.mjs';

const SAMPLE = `
=== ADO | Configure Console Banner ===

PLAY [ADO | Configure OpenShift console banner] ********************************
ok: [localhost]

PLAY RECAP *********************************************************************
localhost                  : ok=12   changed=1    unreachable=0    failed=0    skipped=4    rescued=0    ignored=0

=== ADO | Create Admin HTPasswd User ===

PLAY [ADO | Configure htpass-admin-user] ***************************************
ok: [localhost]

PLAY RECAP *********************************************************************
localhost                  : ok=37   changed=3    unreachable=0    failed=0    skipped=22   rescued=0    ignored=0

[exit code 0]
`;

test('parses per-playbook RECAP without inventing missing fields', () => {
  const results = parsePlaybookRecapResults(SAMPLE);
  assert.equal(results.length, 2);
  assert.equal(results[0].name, 'Configure Console Banner');
  assert.equal(results[0].ok, 12);
  assert.equal(results[0].changed, 1);
  assert.equal(results[0].failed, 0);
  assert.equal(results[0].status, 'passed');
  assert.equal(results[1].name, 'Create Admin HTPasswd User');
  assert.equal(results[1].ok, 37);
  assert.equal(results[1].changed, 3);
  assert.equal(results[1].exitCode, 0);
  assert.equal(results[1].status, 'passed');
});

test('missing RECAP stays unknown with em dash displays', () => {
  const results = parsePlaybookRecapResults(`
=== ADO | Something ===
PLAY [ADO | Something] ***
ok: [localhost]
`);
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, null);
  assert.equal(results[0].status, 'unknown');
  const rows = formatPlaybookRecapRows(results);
  assert.equal(rows[0].displayOk, '—');
  assert.equal(rows[0].statusLabel, 'Unknown');
});

test('failed playbook keeps failed counts and status', () => {
  const results = parsePlaybookRecapResults(`
=== ADO | Broken ===
PLAY [ADO | Broken] ***
fatal: [localhost]: FAILED!
PLAY RECAP ***
localhost : ok=2 changed=0 unreachable=0 failed=1 skipped=0
[exit code 2]
`);
  assert.equal(results[0].status, 'failed');
  assert.equal(results[0].failed, 1);
  assert.equal(results[0].exitCode, 2);
});
