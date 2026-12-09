// P2 persistence security review: what reaches durable run history and with what protection.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  historyStartRun,
  historyFinishRun,
  historyRunDir,
  redactResultStrings
} from '../src/runHistoryStore.mjs';

const require = createRequire(import.meta.url);
const { redactSecretsForLog } = require('../git-username');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function walkFiles(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

test('redactResultStrings redacts nested string leaves and keeps keys and non-strings', () => {
  const input = {
    status: 'failed',
    exitCode: 2,
    gitTokenProvided: true,
    error: 'fatal: unable to access https://oauth2:glpat-SECRET123@git.example/x.git/',
    nested: { list: ['ok', 'https://u:pw-SECRET@h.example/r.git'] },
    nothing: null
  };
  const out = redactResultStrings(input, redactSecretsForLog);
  assert.equal(out.status, 'failed');
  assert.equal(out.exitCode, 2);
  assert.equal(out.gitTokenProvided, true);
  assert.equal(out.nothing, null);
  assert.doesNotMatch(JSON.stringify(out), /glpat-SECRET123|pw-SECRET/);
  assert.match(out.error, /\*\*\*@git\.example/);
  // Input is not mutated.
  assert.match(input.error, /glpat-SECRET123/);
});

test('redactResultStrings without a redactor returns the value unchanged', () => {
  const v = { a: 'b' };
  assert.equal(redactResultStrings(v, undefined), v);
});

test('a redacted failed result never lands in the durable history files', () => {
  const histRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-history-sec-'));
  try {
    historyStartRun(histRoot, { runId: 'run-sec', kind: 'bootstrap', environment: 'dev', startedAt: 1 });
    const raw = {
      status: 'failed',
      exitCode: 2,
      error: 'clone failed: https://oauth2:glpat-LEAKCHECK99@git.example/x.git',
      gitToken: 'glpat-LEAKCHECK99',
      vault_password: 'vault-LEAKCHECK99',
      oauth_token: 'tok-LEAKCHECK99'
    };
    historyFinishRun(histRoot, 'run-sec', {
      status: 'failed',
      result: redactResultStrings(raw, redactSecretsForLog),
      logs: 'log line\n',
      events: 'event line\n',
      config: { aap: { oauth_token: 'tok-LEAKCHECK99', hostname: 'aap.example' }, git: { token: 'glpat-LEAKCHECK99' } }
    });
    const files = walkFiles(histRoot);
    assert.ok(files.length > 3);
    for (const f of files) {
      assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /LEAKCHECK99/, `${f} must not hold a credential`);
    }
    // No stray temp files after a normal write.
    assert.deepEqual(files.filter((f) => f.endsWith('.tmp')), []);
    assert.ok(fs.existsSync(path.join(historyRunDir(histRoot, 'run-sec'), 'result.json')));
  } finally {
    fs.rmSync(histRoot, { recursive: true, force: true });
  }
});

test('server persists the redacted copy of the result, not the raw one', () => {
  const server = read('server.js');
  const start = server.indexOf('function persistLatestResultToDisk');
  const end = server.indexOf('function persistRunStartToDisk');
  const body = server.slice(start, end);
  assert.match(body, /redactResultStrings\(latestDebug\.result, redactLogText\)/);
  assert.doesNotMatch(body, /result: latestDebug\.result/);
  assert.doesNotMatch(body, /persistRunResult\(workRoot, runId, latestDebug\.result\)/);
});

test('restart_pod.sh keeps the history directory private to the owner and group and warns on shared groups', () => {
  const script = read('restart_pod.sh');
  assert.match(script, /chmod 0770 "\$\{dir\}"/);
  assert.doesNotMatch(script, /chmod 0?777|chmod -R 0?777|a\+rwx/);
  assert.match(script, /primary group .* has other members/);
  assert.match(script, /ADO_PREFLIGHT_HISTORY_GROUP_ACCESS=true/);
});
