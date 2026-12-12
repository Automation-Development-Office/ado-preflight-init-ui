/**
 * Browser harness for focused Bootstrap runs (C4). Test only. Never started by the app.
 * Started as a child process by focusedHarness.mjs (HARNESS_MODE, HARNESS_TTL_SECONDS).
 *
 * It runs on its own free port (never 8080 or 8099) in front of a private copy of the real
 * server.js (private HOME, free port). Everything the browser asks goes to that real server
 * except the four Bootstrap routes below, which are answered here with the REAL contract
 * modules (preview, verify-review, acceptance, review tokens) and a FAKE engine:
 *
 *   POST /api/run-plan/preview, /api/run-plan/verify-review, POST /api/bootstrap
 *   GET  /api/bootstrap/result, /api/logs, /api/events   (status of the fake run)
 *
 * The fake engine starts nothing: it records the payload the server finally accepted and
 * reports whatever outcome the test tells it to. No AAP, Git, cluster or Ansible call is made.
 *
 *   mode 'stub'         the routes above are answered here.
 *   mode 'passthrough'  every request goes to the real server.js (real preview, real verify and a
 *                       real POST /api/bootstrap that Bootstrap's own prerequisite rejects
 *                       because the synthetic form has no Project Git Source URL).
 *
 * Test controls (harness only, not part of the app):
 *   GET  /__harness/state      what the fake engine has seen
 *   POST /__harness/outcome    { outcome: 'running'|'complete'|'failed'|'lost', exitCode? }
 *   POST /__harness/busy       { busy: boolean }
 *   POST /__harness/restart    forget every review token (a server restart)
 *   POST /__harness/drop       close the next Bootstrap request without an answer
 *   POST /__harness/reset      forget everything (fake engine and review tokens)
 */
import http from 'node:http';

import { freePort, startPreflight } from '../../tests/helpers/preflightServer.mjs';
import { loadServerFunctions } from '../../tests/helpers/serverFunctions.mjs';
import { createReviewTokenService } from '../../src/reviewToken.mjs';
import { previewRunScope, verifyRunScopeReview } from '../../src/runScopeContract.mjs';
import { acceptAtBoundary, prepareExecution, serializePersistedPayload } from '../../src/executionAcceptance.mjs';
import { preparePayloadForExecution } from '../../src/preflightSecrets.mjs';
import { resolveRunPlan } from '../../src/runPlan.mjs';
import { bootstrapExecutionFingerprintDigest } from '../../src/bootstrapConfigIdentity.mjs';

const fns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => fns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => fns.normalizePreflightPayload(copy);

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

async function startFocusedHarness({ mode = 'stub', ttlSeconds = 600 } = {}) {
  const real = await startPreflight({ env: { PREFLIGHT_REVIEW_TOKEN_TTL_SECONDS: String(ttlSeconds) } });
  let tokens = createReviewTokenService({ ttlSeconds });
  const engine = {
    busy: false,
    runId: null,
    fingerprintDigest: null,
    outcome: 'idle',
    exitCode: null,
    accepted: [],
    refused: [],
    requests: [],
    dropNext: false,
    previews: 0,
    verifies: 0,
    lastToken: null,
    /** Optional override for GET /api/logs (acceptance screenshots). */
    logText: null
  };

  const plain = (value) => JSON.parse(JSON.stringify(value));

  async function handleBootstrap(req, res, raw) {
    let body;
    try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { return sendJson(res, 400, { error: 'bad json' }); }
    engine.requests.push({
      keys: Object.keys(body).sort(),
      run_scope: body.run_scope === undefined ? undefined : plain(body.run_scope),
      hasToken: typeof body.review_token === 'string' && body.review_token.length > 0,
      forbiddenFields: ['included', 'excluded', 'plan', 'includeActions'].filter((k) => k in body || (body.run_scope && k in body.run_scope))
    });
    if (engine.dropNext) {
      engine.dropNext = false;
      // Count it as accepted by the server (the worst case for the UI): the reply never arrives.
      req.socket.destroy();
      return undefined;
    }
    const prepared = prepareExecution({
      body: plain(body),
      endpoint: 'bootstrap',
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: true,
      eligibleEndpoints: ['bootstrap']
    });
    if (!prepared.ok) {
      engine.refused.push({ status: prepared.status, code: prepared.body?.code, reason: prepared.body?.reason });
      return sendJson(res, prepared.status, prepared.body);
    }
    const data = preparePayloadForExecution(prepared.payload);
    const sealed = prepared.seal(data);
    if (!sealed.ok) {
      engine.refused.push({ status: sealed.status, code: sealed.body?.code });
      return sendJson(res, sealed.status, sealed.body);
    }
    const accepted = acceptAtBoundary({
      acceptance: prepared,
      isBusy: () => engine.busy || engine.outcome === 'running',
      begin: () => { engine.outcome = 'running'; }
    });
    if (!accepted.ok) {
      engine.refused.push({ status: accepted.status, code: accepted.body?.code, busy: accepted.body?.status === 'running' });
      return sendJson(res, accepted.status, accepted.body);
    }
    engine.runId = `harness-run-${engine.accepted.length + 1}`;
    // Digest the prepared execution payload (same shape the UI fingerprints), not the
    // raw POST wrapper (review_token / run_scope keys).
    engine.fingerprintDigest = bootstrapExecutionFingerprintDigest(plain(data));
    engine.exitCode = null;
    const persisted = serializePersistedPayload(data);
    const replayed = normalizePayload(normalizePayload(JSON.parse(persisted)));
    const plan = resolveRunPlan({ data: replayed, scope: { mode: 'wizard' }, selection: 'strict' });
    engine.accepted.push({
      runId: engine.runId,
      persistedHasControlKeys: /"run_scope"|"review_token"/.test(persisted),
      persistedHasToken: persisted.includes(body.review_token),
      operations: plan.included.map((op) => op.id).sort(),
      engine: plan.engine,
      // What the server will actually run for the hub-only switches (never a credential).
      hubPublishAdo: replayed?.aap?.hub_publish_ado_collection === true,
      standaloneFlag: replayed?.aap?.standalone_run === true,
      aapGalaxy: plan.included.some((op) => op.id === 'aap.galaxy_setup'),
      components: plan.included.filter((op) => op.kind === 'component' || op.kind === 'component-option').map((op) => op.id).sort()
    });
    return sendJson(res, 202, { status: 'started', runId: engine.runId, startedAt: Date.now(), mode: 'bootstrap', fingerprintDigest: engine.fingerprintDigest });
  }

  function proxy(req, res, raw) {
    const upstream = http.request(
      { host: '127.0.0.1', port: real.port, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${real.port}` } },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers);
        up.pipe(res);
      }
    );
    upstream.on('error', () => { res.writeHead(502); res.end('upstream error'); });
    upstream.end(raw);
  }

  const server = http.createServer(async (req, res) => {
    const raw = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await readBody(req);
    const url = new URL(req.url, 'http://harness');
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /__harness/state') {
      return sendJson(res, 200, { accepted: engine.accepted, refused: engine.refused, requests: engine.requests, outcome: engine.outcome, busy: engine.busy, previews: engine.previews, verifies: engine.verifies, lastToken: engine.lastToken });
    }
    if (route === 'POST /__harness/outcome') {
      const { outcome, exitCode } = JSON.parse(raw.toString('utf8') || '{}');
      engine.outcome = outcome;
      engine.exitCode = exitCode ?? (outcome === 'complete' ? 0 : (outcome === 'failed' ? 2 : null));
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /__harness/busy') {
      engine.busy = JSON.parse(raw.toString('utf8') || '{}').busy === true;
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /__harness/restart') {
      tokens = createReviewTokenService({ ttlSeconds });
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /__harness/reset') {
      Object.assign(engine, {
        busy: false,
        runId: null,
        fingerprintDigest: null,
        outcome: 'idle',
        exitCode: null,
        accepted: [],
        refused: [],
        requests: [],
        dropNext: false,
        previews: 0,
        verifies: 0,
        lastToken: null,
        logText: null
      });
      tokens = createReviewTokenService({ ttlSeconds });
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /__harness/logs') {
      const body = JSON.parse(raw.toString('utf8') || '{}');
      engine.logText = typeof body.text === 'string' ? body.text : null;
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /__harness/drop') {
      engine.dropNext = true;
      return sendJson(res, 200, { ok: true });
    }

    if (mode === 'stub') {
      if (route === 'POST /api/run-plan/preview') {
        let body = {};
        try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { /* handled below */ }
        const result = previewRunScope({
          payload: body.payload, runScope: body.run_scope, normalizeSelection, normalizePayload,
          reviewTokens: tokens, focusedExecution: { enabled: true }
        });
        engine.previews += 1;
        if (result.body?.review?.token) engine.lastToken = result.body.review.token;
        return sendJson(res, result.status, result.body);
      }
      if (route === 'POST /api/run-plan/verify-review') {
        let body = {};
        try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { /* handled below */ }
        const result = verifyRunScopeReview({
          payload: body.payload, runScope: body.run_scope, reviewToken: body.review_token,
          normalizeSelection, normalizePayload, reviewTokens: tokens, consume: false
        });
        engine.verifies += 1;
        return sendJson(res, result.status, result.body);
      }
      if (route === 'POST /api/bootstrap') return handleBootstrap(req, res, raw);
      if (route === 'GET /api/bootstrap/result') {
        if (engine.outcome === 'running') return sendJson(res, 202, { status: 'running', runId: engine.runId, startedAt: Date.now(), mode: 'bootstrap', fingerprintDigest: engine.fingerprintDigest });
        if (engine.outcome === 'complete' || engine.outcome === 'failed') {
          return sendJson(res, 200, { status: engine.outcome, exitCode: engine.exitCode, runId: engine.runId, mode: 'bootstrap', fingerprintDigest: engine.fingerprintDigest });
        }
        if (engine.outcome === 'lost') return sendJson(res, 404, { status: 'idle' });
        return sendJson(res, 404, { status: 'idle' });
      }
      if (route === 'GET /api/logs' && engine.outcome !== 'idle') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        if (typeof engine.logText === 'string') return res.end(engine.logText);
        return res.end(engine.outcome === 'running' ? 'harness: fake Bootstrap running\n' : 'harness: fake Bootstrap output\n');
      }
      if (route === 'POST /api/components/run') {
        // Same fake engine contract as bootstrap — used for No-AAP playbook reruns.
        let body = {};
        try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { /* ignore */ }
        engine.outcome = 'running';
        engine.runId = `harness-playbooks-${engine.accepted.length + 1}`;
        try {
          engine.fingerprintDigest = bootstrapExecutionFingerprintDigest(plain(body));
        } catch {
          engine.fingerprintDigest = engine.fingerprintDigest || `harness-pb-${Date.now()}`;
        }
        engine.exitCode = null;
        engine.accepted.push({
          runId: engine.runId,
          engine: 'playbooks',
          operations: Array.isArray(body.steps) ? body.steps.map((s) => s.id || s).sort() : []
        });
        return sendJson(res, 202, {
          status: 'started',
          runId: engine.runId,
          startedAt: Date.now(),
          mode: 'playbooks',
          fingerprintDigest: engine.fingerprintDigest
        });
      }
      if (route === 'GET /api/events' && engine.outcome !== 'idle') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end(engine.exitCode == null ? 'harness: started\n' : `Bootstrap finished exitCode=${engine.exitCode}\n`);
      }
    }
    return proxy(req, res, raw);
  });

  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    realPort: real.port,
    state: () => fetch(`http://127.0.0.1:${port}/__harness/state`).then((r) => r.json()),
    control: (route, body) => fetch(`http://127.0.0.1:${port}/__harness/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }),
    stop: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      await real.stop();
    }
  };
}

// Run as its own process: Playwright's loader cannot evaluate the server-function extraction.
const harness = await startFocusedHarness({
  mode: process.env.HARNESS_MODE === 'passthrough' ? 'passthrough' : 'stub',
  ttlSeconds: Number(process.env.HARNESS_TTL_SECONDS) || 600
});
console.log(`harness listening on ${harness.port}`);
const shutdown = async () => { await harness.stop().catch(() => {}); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
