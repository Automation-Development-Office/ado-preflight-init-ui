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
 *   POST /__harness/outcome    { outcome: 'running'|'complete'|'failed'|'lost'|'interrupted'|'cancelled', exitCode? }
 *   POST /__harness/busy       { busy: boolean }
 *   POST /__harness/restart    forget every review token (a server restart)
 *   POST /__harness/drop       close the next Bootstrap request without an answer
 *   POST /__harness/reset      forget everything (fake engine and review tokens)
 *   POST /__harness/discovery  { conflicts: boolean, fail: boolean } — Install AAP discover inventory
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { freePort, startPreflight } from '../../tests/helpers/preflightServer.mjs';
import { loadServerFunctions } from '../../tests/helpers/serverFunctions.mjs';
import { createReviewTokenService } from '../../src/reviewToken.mjs';
import { previewRunScope, verifyRunScopeReview } from '../../src/runScopeContract.mjs';
import {
  acceptAtBoundary,
  prepareExecution,
  serializePersistedPayload,
  stripExecutionControlKeys
} from '../../src/executionAcceptance.mjs';
import { preparePayloadForExecution } from '../../src/preflightSecrets.mjs';
import { resolveRunPlan } from '../../src/runPlan.mjs';
import {
  configurationFingerprintDigest,
  emptyBootstrapPayloadRejection
} from '../../src/bootstrapRunState.mjs';
import {
  findLatestAdoCollectionTar,
  listBundledNfsCsiChartsFromCollectionTar,
  nfsCsiChartRequiredByPlan,
  rejectNfsChartIfUnavailable
} from '../../src/nfsCsiChartAvailability.mjs';
import {
  isOpenShiftInstallAapPayload,
  assessInstallAapBootstrapAdmission,
  installAapAdmissionBlockedBody
} from '../../src/aapInstallAdmission.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => fns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => fns.normalizePreflightPayload(copy);

function bundledNfsChartVersions() {
  const candidates = [
    path.join(ROOT, 'collections'),
    path.join('/opt', 'ado-collections')
  ];
  for (const dir of candidates) {
    const tarPath = findLatestAdoCollectionTar(dir);
    if (!tarPath) continue;
    const listed = listBundledNfsCsiChartsFromCollectionTar(tarPath);
    if (listed.ok) return listed.charts.map((c) => c.version);
  }
  return [];
}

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
    interruptMessage: null,
    accepted: [],
    refused: [],
    requests: [],
    dropNext: false,
    previews: 0,
    verifies: 0,
    lastToken: null,
    /** Optional override for GET /api/logs (acceptance screenshots). */
    logText: null,
    /** Install AAP discover: empty ns by default; tests may force conflicts or failure. */
    discovery: { conflicts: false, fail: false, calls: 0 }
  };

  const plain = (value) => JSON.parse(JSON.stringify(value));

  function harnessDiscoverInventory(body = {}) {
    engine.discovery.calls += 1;
    if (engine.discovery.fail) {
      return { ok: false, status: 502, error: 'Harness discovery failure (simulated).' };
    }
    const apiHost = String(body.api_host || body.host || 'https://api.example.test:6443').trim();
    const namespace = String(body.namespace || 'aap').trim() || 'aap';
    const conflicts = engine.discovery.conflicts === true;
    const inventory = {
      apiHost,
      namespace,
      platforms: conflicts ? [{ name: 'aap', conditions: {} }] : [],
      controllers: [],
      hubs: [],
      edas: [],
      pvcs: conflicts ? [{ name: 'postgres-0', aapRelated: true, postgresLikely: true }] : [],
      secrets: [],
      pods: [],
      routes: [],
      operatorCsvs: [],
      postgresPvcs: conflicts ? [{ name: 'postgres-0' }] : [],
      encryptionSecrets: [],
      flags: {
        namespaceHasConflicts: conflicts,
        encryptionRisk: 'none',
        hasPlatform: conflicts,
        hasPostgresPvc: conflicts,
        hasEncryptionSecrets: false
      },
      permissionDenied: false,
      discoveryIncomplete: false,
      errors: []
    };
    return {
      ok: true,
      status: 200,
      inventory,
      recommended: { mode: conflicts ? 'clean_reinstall' : 'fresh', reason: 'harness' },
      cleanupPlan: { items: [], itemCount: 0, planDigest: 'harness' },
      readiness: { ok: !conflicts }
    };
  }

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
    // Same empty/incomplete gate as server.js — focused AAP Hub/Galaxy/auth/license work
    // must pass here without unrelated components (see emptyBootstrapPayloadRejection).
    const emptyReject = emptyBootstrapPayloadRejection(plain(body));
    if (emptyReject) {
      engine.refused.push({ status: 400, code: 'empty-bootstrap-payload', reason: emptyReject.error });
      return sendJson(res, 400, {
        status: 'failed',
        exitCode: 2,
        error: emptyReject.error
      });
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
    // Install AAP admission (same contract as server.js): fresh discover + mode gate.
    if (isOpenShiftInstallAapPayload(data)) {
      const discovered = harnessDiscoverInventory({
        api_host: data?.openshift?.api_host,
        namespace: data?.component_config?.aap?.namespace
      });
      const assessment = assessInstallAapBootstrapAdmission({
        data,
        inventory: discovered.ok ? discovered.inventory : null,
        discoverError: discovered.ok ? '' : (discovered.error || 'Discovery failed'),
        storageClasses: discovered.ok
          ? [{ name: 'nfs-dev', default: true, provisioner: 'nfs.csi.k8s.io' }]
          : null,
        storageDiscoveryStatus: discovered.ok ? 'ok' : '',
        storageDiscoveryError: ''
      });
      if (!assessment.ok) {
        const blocked = installAapAdmissionBlockedBody(assessment);
        engine.refused.push({ status: assessment.status, code: assessment.code, blocked: true });
        return sendJson(res, assessment.status || 409, blocked);
      }
    }
    // Same NFS CSI chart admission as server.js — reject before fake engine starts.
    if (nfsCsiChartRequiredByPlan(data)) {
      const mode = String(data?.deployment_mode || data?.connectivity || '').toLowerCase();
      const disconnected = mode === 'disconnected' || mode === 'airgapped';
      const chartGate = rejectNfsChartIfUnavailable(data, {
        bundledVersions: bundledNfsChartVersions(),
        disconnected,
        customChartConsumable: false
      });
      if (!chartGate.ok) {
        engine.refused.push({ status: chartGate.status, code: chartGate.code });
        return sendJson(res, chartGate.status, {
          status: 'failed',
          exitCode: 2,
          code: chartGate.code,
          error: chartGate.error
        });
      }
    }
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
    // Match production buildAcceptedRunSnapshot: fingerprint the submitted wizard body
    // (control keys stripped), not the prepared/normalized execution payload. Digestion of
    // prepared data falsely marked completed runs stale when only derived defaults differed.
    engine.fingerprintDigest = configurationFingerprintDigest(
      stripExecutionControlKeys(plain(body))
    );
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
      components: plan.included.filter((op) => op.kind === 'component' || op.kind === 'component-option').map((op) => op.id).sort(),
      // Normal-wizard regression observability (never secrets):
      deploymentMode: String(replayed?.deployment_mode || ''),
      aapEnabled: replayed?.aap?.enabled !== false,
      aapVersion: String(replayed?.aap?.version || ''),
      controllerGitSkipTls: replayed?.git?.controller_skip_tls_verify === true,
      certManagerMode: String(replayed?.component_config?.cert_manager?.mode || '')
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
      return sendJson(res, 200, {
        accepted: engine.accepted,
        refused: engine.refused,
        requests: engine.requests,
        outcome: engine.outcome,
        busy: engine.busy,
        previews: engine.previews,
        verifies: engine.verifies,
        lastToken: engine.lastToken,
        discovery: engine.discovery
      });
    }
    if (route === 'POST /__harness/outcome') {
      const body = JSON.parse(raw.toString('utf8') || '{}');
      const { outcome, exitCode, runId, fingerprintDigest, error } = body;
      engine.outcome = outcome;
      engine.exitCode = exitCode ?? (outcome === 'complete' ? 0 : (outcome === 'failed' ? 2 : null));
      engine.interruptMessage = typeof error === 'string' ? error : null;
      if (typeof runId === 'string' && runId) engine.runId = runId;
      if (typeof fingerprintDigest === 'string' && fingerprintDigest) {
        engine.fingerprintDigest = fingerprintDigest;
      }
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
        interruptMessage: null,
        accepted: [],
        refused: [],
        requests: [],
        dropNext: false,
        previews: 0,
        verifies: 0,
        lastToken: null,
        logText: null,
        discovery: { conflicts: false, fail: false, calls: 0 }
      });
      tokens = createReviewTokenService({ ttlSeconds });
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /__harness/discovery') {
      const body = JSON.parse(raw.toString('utf8') || '{}');
      if (typeof body.conflicts === 'boolean') engine.discovery.conflicts = body.conflicts;
      if (typeof body.fail === 'boolean') engine.discovery.fail = body.fail;
      return sendJson(res, 200, { ok: true, discovery: engine.discovery });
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
      // Chart inventory must not depend on visiting Storage; return bundled versions immediately.
      if (route === 'GET /api/nfs-csi/charts') {
        return sendJson(res, 200, {
          ok: true,
          versions: ['4.11.0'],
          charts: [{ version: '4.11.0', filename: 'csi-driver-nfs-4.11.0.tgz' }],
          defaultVersion: '4.11.0',
          error: null
        });
      }
      if (route === 'POST /api/openshift/aap-install/discover') {
        let body = {};
        try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { /* empty */ }
        const discovered = harnessDiscoverInventory(body);
        if (!discovered.ok) {
          return sendJson(res, discovered.status || 502, { error: discovered.error });
        }
        return sendJson(res, 200, {
          inventory: discovered.inventory,
          recommended: discovered.recommended,
          cleanupPlan: discovered.cleanupPlan,
          readiness: discovered.readiness
        });
      }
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
        if (engine.outcome === 'complete' || engine.outcome === 'failed'
          || engine.outcome === 'interrupted' || engine.outcome === 'cancelled') {
          return sendJson(res, 200, {
            status: engine.outcome,
            exitCode: engine.exitCode,
            runId: engine.runId,
            mode: 'bootstrap',
            fingerprintDigest: engine.fingerprintDigest,
            error: engine.outcome === 'interrupted' || engine.outcome === 'cancelled'
              ? (engine.interruptMessage || 'Run was stopped before completion.')
              : undefined
          });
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
        // Preserve the generation fingerprint (real server keeps runSnapshot digest).
        // Recomputing from the playbook body incorrectly marks the console stale and
        // hides Generated Playbooks after the first successful playbook run.
        let body = {};
        try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { /* ignore */ }
        engine.outcome = 'running';
        engine.runId = `harness-playbooks-${engine.accepted.length + 1}`;
        if (typeof body.fingerprintDigest === 'string' && body.fingerprintDigest) {
          engine.fingerprintDigest = body.fingerprintDigest;
        } else if (!engine.fingerprintDigest) {
          engine.fingerprintDigest = `harness-pb-${Date.now()}`;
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
