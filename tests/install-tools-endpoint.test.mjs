/**
 * Real server checks for O5.1a installation-tools routes.
 * Does not download real Red Hat archives. Does not touch ports 8080 or 8099.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPreflight } from './helpers/preflightServer.mjs';

const toolsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-tools-ep-'));
let preflight;

before(async () => {
  preflight = await startPreflight({
    env: {
      PREFLIGHT_TOOLS_DIR: toolsDir,
      PREFLIGHT_TOOLS_DOWNLOADS: 'false',
      PREFLIGHT_TOOLS_RESERVE_BYTES: String(1024 * 1024),
      PREFLIGHT_TOOLS_MAX_MANAGED_BYTES: String(8 * 1024 * 1024 * 1024),
      ADO_PREFLIGHT_TERMINAL_ENABLED: 'false'
    }
  });
});

after(async () => {
  if (preflight) await preflight.stop();
  fs.rmSync(toolsDir, { recursive: true, force: true });
});

const base = () => `http://127.0.0.1:${preflight.port}`;

async function post(pathname, body) {
  const response = await fetch(`${base()}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

async function get(pathname) {
  const response = await fetch(`${base()}${pathname}`);
  return { status: response.status, json: await response.json().catch(() => null) };
}

test('tools contract and storage', async () => {
  const contract = await get('/api/openshift-agent/tools/contract');
  assert.equal(contract.status, 200);
  assert.equal(contract.json.ok, true);
  assert.equal(contract.json.contract.version, 1);
  assert.ok(contract.json.contract.tools.some((tool) => tool.id === 'openshift-install'));

  const storage = await get('/api/openshift-agent/tools/storage');
  assert.equal(storage.status, 200);
  assert.equal(storage.json.ok, true);
  assert.ok(Number(storage.json.storage.availableBytes) > 0);
});

test('inventory distinguishes connected optional oc-mirror from disconnected conditional', async () => {
  const connected = await post('/api/openshift-agent/tools/inventory', {
    release: '4.22.24',
    disconnected: false,
    targetArchitecture: 'amd64'
  });
  assert.equal(connected.json.ok, true);
  assert.equal(connected.json.tools.find((tool) => tool.id === 'oc-mirror').requirement, 'optional');

  const disconnected = await post('/api/openshift-agent/tools/inventory', {
    release: '4.22.24',
    disconnected: true
  });
  assert.equal(disconnected.json.tools.find((tool) => tool.id === 'oc-mirror').requirement, 'conditional');
});

test('downloads are disabled by env and disconnected prepare is refused', async () => {
  const prepare = await post('/api/openshift-agent/tools/prepare', {
    tool: 'openshift-install',
    release: '4.22.24',
    disconnected: false
  });
  assert.equal(prepare.status, 409);
  assert.equal(prepare.json.code, 'downloads-disabled');

  const offline = await post('/api/openshift-agent/tools/prepare', {
    tool: 'openshift-install',
    release: '4.22.24',
    disconnected: true
  });
  assert.equal(offline.status, 409);
  assert.equal(offline.json.code, 'disconnected-mode');

  const downloads = await post('/api/openshift-agent/tools/downloads', {
    release: '4.22.24',
    disconnected: true
  });
  assert.equal(downloads.status, 409);
  assert.equal(downloads.json.code, 'disconnected-mode');
});

test('minor release is refused and execution gate stays closed', async () => {
  const prepare = await post('/api/openshift-agent/tools/prepare', {
    tool: 'openshift-install',
    release: '4.22',
    disconnected: false
  });
  assert.equal(prepare.status, 400);
  assert.equal(prepare.json.code, 'release-not-exact');

  for (const action of ['image', 'pxe', 'install']) {
    const run = await post('/api/openshift-agent/run', { action });
    assert.equal(run.status, 409, action);
    assert.equal(run.json.code, 'agent-install-execution-not-enabled', action);
  }
});
