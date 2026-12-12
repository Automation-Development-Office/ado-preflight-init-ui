/**
 * AG1 Airgap Architect Connect/Discover — unit tests with injectable transport.
 * No live Architect. No mirroring endpoints.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

import {
  AIRGAP_AG1_ALLOWED_PATHS,
  AIRGAP_DISCOVER_PATHS,
  AIRGAP_DISCOVER_STATUS,
  architectConfigResponse,
  discoverAirgapArchitect,
  getArchitectJson,
  resolveArchitectEndpoints
} from '../src/airgapArchitectDiscover.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tableGet(table) {
  const calls = [];
  const getJson = async (_base, relativePath) => {
    calls.push(relativePath);
    assert.ok(AIRGAP_AG1_ALLOWED_PATHS.includes(relativePath), `unexpected path ${relativePath}`);
    return table[relativePath] || { ok: false, kind: 'http_error', status: 404 };
  };
  return { getJson, calls };
}

test('resolveArchitectEndpoints does not invent ports and separates UI from backend', () => {
  const a = resolveArchitectEndpoints({
    AIRGAP_ARCHITECT_URL: 'https://architect.example:9443',
    AIRGAP_ARCHITECT_UI_URL: 'https://architect-ui.example'
  });
  assert.equal(a.configured, true);
  assert.equal(a.backendOrigin, 'https://architect.example:9443');
  assert.equal(a.uiOrigin, 'https://architect-ui.example');
  assert.notEqual(a.backendOrigin, a.uiOrigin);

  const unset = resolveArchitectEndpoints({});
  assert.equal(unset.configured, false);
  assert.equal(unset.backendOrigin, null);
  assert.equal(unset.uiOrigin, null);
});

test('architectConfigResponse is not_configured without env', () => {
  const cfg = architectConfigResponse({});
  assert.equal(cfg.configured, false);
  assert.equal(cfg.status, AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED);
  assert.equal(cfg.installationReady, undefined);
});

test('discover success: connected and ready with version', async () => {
  const { getJson, calls } = tableGet({
    [AIRGAP_DISCOVER_PATHS.health]: { ok: true, status: 200, body: { status: 'ok' } },
    [AIRGAP_DISCOVER_PATHS.ready]: { ok: true, status: 200, body: { ready: true, dataDirWritable: true } },
    [AIRGAP_DISCOVER_PATHS.buildInfo]: {
      ok: true,
      status: 200,
      body: { version: '2.4.0', gitSha: 'abc123', buildTime: '2026-01-01', repo: 'openshift-airgap-architect' }
    }
  });
  const result = await discoverAirgapArchitect({
    env: {
      AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000',
      AIRGAP_ARCHITECT_UI_URL: 'http://127.0.0.1:5173'
    },
    getJson
  });
  assert.equal(result.status, AIRGAP_DISCOVER_STATUS.CONNECTED_READY);
  assert.equal(result.ok, true);
  assert.equal(result.version, '2.4.0');
  assert.equal(result.installationReady, false);
  assert.equal(result.mirroringVerified, false);
  assert.equal(result.legacyGenerateUsed, false);
  assert.deepEqual(calls, [
    AIRGAP_DISCOVER_PATHS.health,
    AIRGAP_DISCOVER_PATHS.ready,
    AIRGAP_DISCOVER_PATHS.buildInfo
  ]);
  assert.equal(result.uiOrigin, 'http://127.0.0.1:5173');
  assert.equal(result.backendOrigin, 'http://127.0.0.1:4000');
});

test('discover connected but not ready', async () => {
  const { getJson } = tableGet({
    [AIRGAP_DISCOVER_PATHS.health]: { ok: true, status: 200, body: { status: 'ok' } },
    [AIRGAP_DISCOVER_PATHS.ready]: { ok: true, status: 200, body: { ready: false } },
    [AIRGAP_DISCOVER_PATHS.buildInfo]: { ok: true, status: 200, body: { version: '2.4.0' } }
  });
  const result = await discoverAirgapArchitect({
    env: { AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000' },
    getJson
  });
  assert.equal(result.status, AIRGAP_DISCOVER_STATUS.CONNECTED_NOT_READY);
  assert.equal(result.ok, true);
});

test('authentication required', async () => {
  const { getJson } = tableGet({
    [AIRGAP_DISCOVER_PATHS.health]: { ok: false, status: 401, kind: 'unauthorized' }
  });
  const result = await discoverAirgapArchitect({
    env: { AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000' },
    getJson
  });
  assert.equal(result.status, AIRGAP_DISCOVER_STATUS.AUTH_REQUIRED);
});

test('malformed health JSON is unsupported', async () => {
  const { getJson } = tableGet({
    [AIRGAP_DISCOVER_PATHS.health]: { ok: false, status: 200, kind: 'bad_json' }
  });
  const result = await discoverAirgapArchitect({
    env: { AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000' },
    getJson
  });
  assert.equal(result.status, AIRGAP_DISCOVER_STATUS.UNSUPPORTED);
});

test('timeout and unreachable', async () => {
  const timeout = await discoverAirgapArchitect({
    env: { AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000' },
    getJson: async () => ({ ok: false, kind: 'timeout' })
  });
  assert.equal(timeout.status, AIRGAP_DISCOVER_STATUS.TIMEOUT);

  const down = await discoverAirgapArchitect({
    env: { AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000' },
    getJson: async () => ({ ok: false, kind: 'unreachable' })
  });
  assert.equal(down.status, AIRGAP_DISCOVER_STATUS.UNREACHABLE);
});

test('redirect refused', async () => {
  const result = await discoverAirgapArchitect({
    env: { AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000' },
    getJson: async () => ({ ok: false, status: 302, kind: 'redirect' })
  });
  assert.equal(result.status, AIRGAP_DISCOVER_STATUS.REDIRECT_REFUSED);
});

test('oversized response refused', async () => {
  const result = await discoverAirgapArchitect({
    env: { AIRGAP_ARCHITECT_URL: 'http://127.0.0.1:4000' },
    getJson: async () => ({ ok: false, status: 200, kind: 'oversized' })
  });
  assert.equal(result.status, AIRGAP_DISCOVER_STATUS.OVERSIZED);
});

test('getArchitectJson allows only fixed paths; redirect and oversized via hooks', async () => {
  const denied = await getArchitectJson('http://127.0.0.1:9', '/api/mirroring/profiles');
  assert.equal(denied.kind, 'bad_request');

  const redirected = await getArchitectJson('http://127.0.0.1:9', AIRGAP_DISCOVER_PATHS.health, {
    request: async () => ({ ok: false, status: 302, kind: 'redirect' })
  });
  assert.equal(redirected.kind, 'redirect');

  const oversized = await getArchitectJson('http://127.0.0.1:9', AIRGAP_DISCOVER_PATHS.ready, {
    request: async () => ({ ok: false, status: 200, kind: 'oversized' })
  });
  assert.equal(oversized.kind, 'oversized');
});

test('getArchitectJson reads a real health response and refuses a redirect response', async () => {
  const port = await freePort();
  const server = http.createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (req.url === '/api/ready') {
      res.writeHead(302, { Location: 'http://evil.example/api/ready' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${port}`;
    const health = await getArchitectJson(base, AIRGAP_DISCOVER_PATHS.health);
    assert.equal(health.ok, true);
    assert.equal(health.body?.status, 'ok');
    const ready = await getArchitectJson(base, AIRGAP_DISCOVER_PATHS.ready);
    assert.equal(ready.kind, 'redirect');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('server routes expose config + discover and do not call generate for discover', async () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(serverSrc, /app\.get\('\/api\/airgap-architect\/config'/);
  assert.match(serverSrc, /app\.post\('\/api\/airgap-architect\/discover'/);
  assert.match(serverSrc, /discoverAirgapArchitect/);
  const discoverStart = serverSrc.indexOf("app.post('/api/airgap-architect/discover'");
  assert.ok(discoverStart > 0);
  const discoverHandler = serverSrc.slice(discoverStart, discoverStart + 1200);
  assert.doesNotMatch(discoverHandler, /\/api\/generate/);
  assert.doesNotMatch(discoverHandler, /\/api\/mirroring|oc-mirror|ocmirror/i);
});

test('Air-Gapped UI holds mirror source radios and Architect test control', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(app, /data-testid="airgap-mirror-source-section"/);
  assert.match(app, /data-testid="mirror-source-existing"/);
  assert.match(app, /data-testid="mirror-source-architect"/);
  assert.match(app, /data-testid="airgap-architect-test"/);
  assert.match(app, /mirror_content_source/);
  // Architect block is gated on Air-Gapped Installation method.
  assert.match(app, /INSTALL_METHOD_AIRGAPPED/);
});

test('HTTP integration: config and discover against fake Architect', async () => {
  const architectPort = await freePort();
  const architect = http.createServer((req, res) => {
    const respond = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/api/health') return respond(200, { status: 'ok' });
    if (req.url === '/api/ready') return respond(200, { ready: true });
    if (req.url === '/api/build-info') return respond(200, { version: '2.4.0', gitSha: 'deadbeef' });
    if (req.url?.startsWith('/api/mirroring') || req.url === '/api/generate') {
      respond(500, { error: 'AG1 must not call this' });
      return;
    }
    respond(404, { error: 'missing' });
  });
  await new Promise((resolve) => architect.listen(architectPort, '127.0.0.1', resolve));

  const preflight = await startPreflight({
    env: {
      AIRGAP_ARCHITECT_URL: `http://127.0.0.1:${architectPort}`,
      AIRGAP_ARCHITECT_UI_URL: 'http://127.0.0.1:5173'
    }
  });
  try {
    const cfgRes = await fetch(`http://127.0.0.1:${preflight.port}/api/airgap-architect/config`);
    const cfg = await cfgRes.json();
    assert.equal(cfg.configured, true);
    assert.equal(cfg.backendOrigin, `http://127.0.0.1:${architectPort}`);
    assert.equal(cfg.uiOrigin, 'http://127.0.0.1:5173');

    const discRes = await fetch(`http://127.0.0.1:${preflight.port}/api/airgap-architect/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const disc = await discRes.json();
    assert.equal(disc.status, AIRGAP_DISCOVER_STATUS.CONNECTED_READY);
    assert.equal(disc.version, '2.4.0');
    assert.equal(disc.installationReady, false);
    assert.doesNotMatch(JSON.stringify(disc), /AG1 must not call this/);
  } finally {
    await preflight.stop();
    await new Promise((resolve) => architect.close(resolve));
  }
});
