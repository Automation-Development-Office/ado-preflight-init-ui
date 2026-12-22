/**
 * Actual server.js admission and result isolation.
 *
 * The P0 defect restored a previous completed run into live buffers while a new
 * request was still admitting. These tests start the real server on a private
 * work root and poll the real /api/bootstrap/result endpoint.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startPreflight } from './helpers/preflightServer.mjs';
import {
  persistRunBuffers,
  persistRunResult,
  persistRunStart
} from '../src/bootstrapRunStore.mjs';
import { bootstrapExecutionFingerprintDigest } from '../src/bootstrapConfigIdentity.mjs';

const PREV_RUN = 'run-prev-without-aap';
const PREV_FP = 'ed9105f26fe94f7a';
const PREV_LOG = [
  '$ python3 local_components.py --request /tmp/ado-components-oUfZtz/request.json',
  '=== ADO | Deploy RHBK ===',
  'Mode:         Local / No AAP',
  'RESULT:',
  JSON.stringify({ status: 'complete', runId: PREV_RUN, fingerprintDigest: PREV_FP })
].join('\n');

function seedCompletedRun(workRoot, {
  runId = PREV_RUN,
  fingerprintDigest = PREV_FP,
  status = 'complete',
  logs = PREV_LOG,
  aapEnabled = false
} = {}) {
  persistRunStart(workRoot, {
    runId,
    mode: 'bootstrap',
    startedAt: Date.now() - 60_000,
    fingerprintDigest,
    environment: 'dev',
    selectedComponents: ['openshift'],
    selectedComponentApps: ['rhbk', 'rhbk_realm']
  });
  persistRunBuffers(workRoot, runId, {
    logs,
    events: `[prev] Bootstrap finished exitCode=${status === 'complete' ? 0 : 2}\n`
  });
  persistRunResult(workRoot, runId, {
    status,
    exitCode: status === 'complete' ? 0 : 2,
    mode: 'bootstrap',
    runId,
    fingerprintDigest,
    fingerprint: { aap_enabled: aapEnabled, environment: 'dev' },
    bootstrapRecap: '\n=== ADO Bootstrap Recap ===\nConfigure Controller (Using AAP): no\n',
    scaffoldingFlags: {
      generate_aap_configs: aapEnabled,
      apply_aap_configs: aapEnabled,
      bootstrap_apply_aap_configs: aapEnabled
    }
  });
}

function withoutAapPayload(extra = {}) {
  return {
    environment: 'dev',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['install', 'realm'] },
    aap: {
      enabled: false,
      hostname: '',
      organization: 'DEV',
      project: 'DEV-project',
      vault_password: 'vault-test',
      git_url: 'https://git.example.test/bootstrap.git'
    },
    git: {
      url: 'https://git.example.test/bootstrap.git',
      token: 'token-test',
      auto_push: false,
      branch: 'main'
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'ocp-test',
      apps_domain: 'apps.example.test'
    },
    vault: { encrypt: false },
    ...extra
  };
}

function usingAapPayload(hostname, extra = {}) {
  return {
    ...withoutAapPayload(),
    aap: {
      enabled: true,
      hostname,
      organization: 'DEV',
      project: 'DEV-project',
      oauth_token: 'oauth-test',
      vault_password: 'vault-test',
      git_url: 'https://git.example.test/bootstrap.git',
      execution_environment: 'ee-supported-rhel9',
      skip_tls_verify: true
    },
    ...extra
  };
}

async function listenPing({ delayMs = 0, status = 200 } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname.includes('/execution_environments')) {
      send(200, {
        count: 1,
        results: [{ name: 'ee-supported-rhel9', image: 'registry.redhat.io/ee:latest', organization: null }]
      });
      return;
    }
    const reply = () => send(status, { version: '4.5.0', pong: true });
    if (delayMs > 0 && url.pathname.includes('/ping')) setTimeout(reply, delayMs);
    else reply();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function jsonFetch(base, route, options) {
  const res = await fetch(`${base}${route}`, options);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* plain */ }
  return { status: res.status, body, text };
}

async function waitFor(predicate, { timeoutMs = 20_000, intervalMs = 50 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await predicate();
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`timed out; last=${JSON.stringify(last)}`);
}

async function collectAdmissionPolls(base, { timeoutMs = 2200 } = {}) {
  const samples = [];
  const deadline = Date.now() + timeoutMs;
  let sawAdmission = false;
  while (Date.now() < deadline) {
    const result = await jsonFetch(base, '/api/bootstrap/result');
    const logs = await jsonFetch(base, '/api/logs');
    samples.push({ result, logs: logs.text });
    if (result.status === 202) sawAdmission = true;
    if (sawAdmission && result.status === 202 && result.body?.status === 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return samples;
}

function assertAdmissionSamples(samples, previousRunId) {
  let sawAdmission = false;
  for (const sample of samples) {
    if (sample.result.status === 202) sawAdmission = true;
    if (!sawAdmission) continue;
    if (
      sample.result.body?.runId === previousRunId
      && ['complete', 'failed'].includes(sample.result.body?.status)
    ) {
      assert.fail(`previous run restored during admission: ${JSON.stringify(sample.result.body)}`);
    }
    if (sample.result.status === 202) {
      assert.notEqual(sample.result.body?.runId, previousRunId);
      assert.notEqual(sample.result.body?.status, 'complete');
      assert.notEqual(sample.result.body?.status, 'failed');
      assert.equal(sample.logs.includes('ado-components-oUfZtz'), false, sample.logs.slice(0, 300));
      assert.equal(sample.logs.includes('previous failed run'), false, sample.logs.slice(0, 300));
    }
  }
  assert.ok(
    sawAdmission,
    `expected admission polls, saw ${JSON.stringify(samples.map((s) => [s.result.status, s.result.body?.status, s.result.body?.runId]))}`
  );
}

test('admission never restores a previous completed run into live result or logs', async () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-admit-'));
  seedCompletedRun(workRoot);
  const ping = await listenPing({ delayMs: 1800 });
  const server = await startPreflight({ workRoot });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const idle = await jsonFetch(base, '/api/bootstrap/result');
    assert.equal(idle.status, 200);
    assert.equal(idle.body.runId, PREV_RUN);
    assert.equal(idle.body.status, 'complete');

    const started = fetch(`${base}/api/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(usingAapPayload(ping.url))
    }).catch((err) => ({ status: 0, error: err.message, json: async () => ({}) }));

    const samples = await collectAdmissionPolls(base, { timeoutMs: 1600 });
    assertAdmissionSamples(samples, PREV_RUN);

    const accepted = await started;
    const acceptedBody = await accepted.json().catch(() => ({}));
    assert.equal(accepted.status, 202, JSON.stringify(acceptedBody));
    assert.ok(acceptedBody.runId);
    assert.notEqual(acceptedBody.runId, PREV_RUN);

    const terminal = await waitFor(async () => {
      const result = await jsonFetch(base, '/api/bootstrap/result');
      if (result.status === 200 && ['complete', 'failed'].includes(result.body?.status)) return result;
      return null;
    }, { timeoutMs: 45_000 });

    assert.equal(terminal.body.runId, acceptedBody.runId);
    assert.notEqual(terminal.body.runId, PREV_RUN);
    const finalLogs = await jsonFetch(base, '/api/logs');
    assert.equal(finalLogs.text.includes('ado-components-oUfZtz'), false);
    const resultBlocks = finalLogs.text.split('\nRESULT:\n').length - 1;
    assert.ok(resultBlocks <= 1, `mixed RESULT blocks: ${resultBlocks}`);

    const history = await jsonFetch(base, `/api/history/runs/${acceptedBody.runId}/logs`);
    if (history.status === 200) {
      assert.equal(history.text.includes('ado-components-oUfZtz'), false);
    }
    const previous = await jsonFetch(base, `/api/history/runs/${PREV_RUN}/logs`);
    if (previous.status === 200) {
      assert.match(previous.text, /ado-components-oUfZtz/);
    }
  } finally {
    await server.stop();
    await ping.close();
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('same-mode consecutive executions keep distinct run identities with identical fingerprints', async () => {
  const ping = await listenPing({ delayMs: 0 });
  const server = await startPreflight();
  const base = `http://127.0.0.1:${server.port}`;
  const payload = usingAapPayload(ping.url);
  const digest = bootstrapExecutionFingerprintDigest(payload);
  try {
    const first = await jsonFetch(base, '/api/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(first.status, 202, JSON.stringify(first.body));
    const firstDone = await waitFor(async () => {
      const result = await jsonFetch(base, '/api/bootstrap/result');
      if (result.status === 200 && ['complete', 'failed'].includes(result.body?.status)) return result.body;
      return null;
    }, { timeoutMs: 45_000 });
    assert.equal(firstDone.runId, first.body.runId);

    const second = await jsonFetch(base, '/api/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(second.status, 202, JSON.stringify(second.body));
    assert.notEqual(second.body.runId, first.body.runId);
    assert.equal(second.body.fingerprintDigest, first.body.fingerprintDigest);
    assert.equal(second.body.fingerprintDigest, digest);

    const during = await jsonFetch(base, '/api/bootstrap/result');
    if (during.status === 200) {
      assert.notEqual(during.body.runId, first.body.runId);
    } else {
      assert.equal(during.status, 202);
      if (during.body.runId) assert.equal(during.body.runId, second.body.runId);
    }

    const secondDone = await waitFor(async () => {
      const result = await jsonFetch(base, '/api/bootstrap/result');
      if (result.status === 200 && result.body?.runId === second.body.runId
        && ['complete', 'failed'].includes(result.body?.status)) {
        return result.body;
      }
      return null;
    }, { timeoutMs: 45_000 });
    assert.equal(secondDone.fingerprintDigest, firstDone.fingerprintDigest);
    assert.notEqual(secondDone.runId, firstDone.runId);
  } finally {
    await server.stop();
    await ping.close();
  }
});

test('previous failed run is not returned as the new admission result', async () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-fail-'));
  seedCompletedRun(workRoot, { status: 'failed', logs: 'fatal: previous failed run\n' });
  const ping = await listenPing({ delayMs: 1600 });
  const server = await startPreflight({ workRoot });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const started = fetch(`${base}/api/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(usingAapPayload(ping.url))
    }).catch((err) => ({ status: 0, error: err.message }));
    const samples = await collectAdmissionPolls(base, { timeoutMs: 1400 });
    assertAdmissionSamples(samples, PREV_RUN);
    const accepted = await started;
    assert.equal(accepted.status, 202, accepted.error || '');
  } finally {
    await server.stop();
    await ping.close();
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('admission rejection releases ownership and keeps the previous run recoverable', async () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-reject-'));
  seedCompletedRun(workRoot);
  const ping = await listenPing({ delayMs: 0, status: 503 });
  const server = await startPreflight({ workRoot });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const rejected = await jsonFetch(base, '/api/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(usingAapPayload(ping.url))
    });
    assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
    const idle = await waitFor(async () => {
      const result = await jsonFetch(base, '/api/bootstrap/result');
      if (result.status === 200 && result.body?.runId === PREV_RUN) return result;
      return null;
    }, { timeoutMs: 3000 });
    assert.equal(idle.body.status, 'complete');
    const logs = await jsonFetch(base, '/api/logs');
    assert.match(logs.text, /ado-components-oUfZtz/);
  } finally {
    await server.stop();
    await ping.close();
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('duplicate admission is rejected while the first request still owns admission', async () => {
  const ping = await listenPing({ delayMs: 1600 });
  const server = await startPreflight();
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const first = fetch(`${base}/api/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(usingAapPayload(ping.url))
    });
    await waitFor(async () => {
      const result = await jsonFetch(base, '/api/bootstrap/result');
      return result.status === 202 ? result : null;
    }, { timeoutMs: 1500 });
    const second = await jsonFetch(base, '/api/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(usingAapPayload(ping.url))
    });
    assert.equal(second.status, 409, JSON.stringify(second.body));
    const accepted = await first;
    assert.equal(accepted.status, 202);
  } finally {
    await server.stop();
    await ping.close();
  }
});

test('process restart recovers the historical result without treating it as a new run', async () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-restart-'));
  seedCompletedRun(workRoot);
  const first = await startPreflight({ workRoot });
  try {
    const result = await jsonFetch(`http://127.0.0.1:${first.port}`, '/api/bootstrap/result');
    assert.equal(result.status, 200);
    assert.equal(result.body.runId, PREV_RUN);
    const logs = await jsonFetch(`http://127.0.0.1:${first.port}`, '/api/logs');
    assert.match(logs.text, /ado-components-oUfZtz/);
  } finally {
    await first.stop();
  }
  const second = await startPreflight({ workRoot });
  try {
    const result = await jsonFetch(`http://127.0.0.1:${second.port}`, '/api/bootstrap/result');
    assert.equal(result.status, 200);
    assert.equal(result.body.runId, PREV_RUN);
    assert.equal(result.body.status, 'complete');
    const plan = await jsonFetch(`http://127.0.0.1:${second.port}`, '/api/components/plan');
    assert.equal(plan.status, 404, JSON.stringify(plan.body));
    const run = await jsonFetch(`http://127.0.0.1:${second.port}`, '/api/components/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planId: 'restored-plan',
        steps: ['playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml'],
        formFingerprintDigest: PREV_FP,
        expectedFingerprintDigest: PREV_FP,
        preflight: withoutAapPayload()
      })
    });
    assert.ok([404, 409].includes(run.status), JSON.stringify(run.body));
  } finally {
    await second.stop();
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('local component dispatch is rejected for Using AAP, admission, and stale identity', async () => {
  const ping = await listenPing({ delayMs: 1600 });
  const server = await startPreflight();
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const mode = await jsonFetch(base, '/api/execution-mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aapEnabled: true })
    });
    assert.equal(mode.status, 200, JSON.stringify(mode.body));
    const confirmed = await jsonFetch(base, '/api/execution-mode');
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.aapEnabled, true);
    assert.equal(confirmed.body.localDispatchAuthorized, false);
    const usingAap = await jsonFetch(base, '/api/components/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planId: 'stale-plan',
        steps: ['playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml'],
        formFingerprintDigest: 'aaaa',
        aap: { enabled: false }
      })
    });
    assert.equal(usingAap.status, 409, JSON.stringify(usingAap.body));
    assert.match(String(usingAap.body?.error || ''), /Using AAP|Not using AAP|local/i);

    const started = fetch(`${base}/api/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(usingAapPayload(ping.url))
    });
    await waitFor(async () => {
      const result = await jsonFetch(base, '/api/bootstrap/result');
      return result.status === 202 ? result : null;
    }, { timeoutMs: 1500 });
    const during = await jsonFetch(base, '/api/components/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planId: 'stale-plan',
        steps: ['playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml']
      })
    });
    assert.equal(during.status, 409, JSON.stringify(during.body));
    await started;
  } finally {
    await server.stop();
    await ping.close();
  }
});

test('token and connectivity checks do not append execution events onto a completed run', async () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-token-'));
  seedCompletedRun(workRoot);
  const server = await startPreflight({ workRoot });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    await waitFor(async () => {
      const idle = await jsonFetch(base, '/api/bootstrap/result');
      return idle.status === 200 && idle.body?.runId === PREV_RUN ? idle : null;
    });
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const before = await jsonFetch(base, `/api/history/runs/${PREV_RUN}/events`);
    await jsonFetch(base, '/api/openshift/test-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_host: 'https://127.0.0.1:9',
        token: 'unused',
        skip_tls_verify: true
      })
    });
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const after = await jsonFetch(base, `/api/history/runs/${PREV_RUN}/events`);
    assert.equal(after.text, before.text);
  } finally {
    await server.stop();
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('delayed previous-run identity cannot be treated as the accepted run', async () => {
  const { terminalResultBelongsToAcceptedRun } = await import('../src/bootstrapAdmissionOwnership.mjs');
  assert.equal(terminalResultBelongsToAcceptedRun({
    requestAccepted: true,
    acceptedRunId: 'run-current',
    resultRunId: PREV_RUN,
    acceptedFingerprint: PREV_FP,
    resultFingerprint: PREV_FP
  }), false);
});
