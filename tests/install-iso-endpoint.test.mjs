/**
 * O5.1b — real server routes for ISO generation with a fixture installer.
 * Does not generate a real OpenShift ISO. Does not touch ports 8080 or 8099.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPreflight } from './helpers/preflightServer.mjs';
import { activateCredentialProtection } from './helpers/credentialProtectionTest.mjs';

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const CONNECTED = JSON.parse(fs.readFileSync(new URL('connected-4.18.input.json', FIXTURES), 'utf8'));

const toolsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-ep-tools-'));
const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-ep-iso-'));
const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-ep-auth-'));
const fixtureInstaller = path.join(isoDir, 'fake-openshift-install');
fs.writeFileSync(fixtureInstaller, `#!/bin/sh
set -e
dir=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then dir="$2"; shift 2; continue; fi
  shift
done
printf 'ENDPOINT_ISO' > "$dir/agent.x86_64.iso"
echo "created"
`, { mode: 0o755 });

let preflight;

before(async () => {
  preflight = await startPreflight({
    env: {
      PREFLIGHT_TOOLS_DIR: toolsDir,
      PREFLIGHT_TOOLS_DOWNLOADS: 'false',
      PREFLIGHT_ISO_DIR: isoDir,
      PREFLIGHT_ISO_INSTALLER_PATH: fixtureInstaller,
      PREFLIGHT_ISO_INSTALLER_VERSION: '4.18.5',
      PREFLIGHT_ISO_RESERVE_BYTES: '1024',
      PREFLIGHT_ISO_PEAK_BYTES: '1024',
      PREFLIGHT_ISO_MAX_BYTES: String(1024 * 1024),
      PREFLIGHT_AUTH_DIR: authDir,
      ADO_PREFLIGHT_TERMINAL_ENABLED: 'false'
    }
  });
  await activateCredentialProtection(base(), { authDir });
});

after(async () => {
  if (preflight) await preflight.stop();
  fs.rmSync(toolsDir, { recursive: true, force: true });
  fs.rmSync(isoDir, { recursive: true, force: true });
  fs.rmSync(authDir, { recursive: true, force: true });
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
  return { status: response.status, json: await response.json().catch(() => null), response };
}

function inputBody() {
  return {
    ...CONNECTED,
    openshift_version: '4.18.5',
    disconnected: false,
    media: 'iso'
  };
}

test('iso contract and fingerprint', async () => {
  const contract = await get('/api/openshift-agent/iso/contract');
  assert.equal(contract.status, 200);
  assert.equal(contract.json.ok, true);
  assert.equal(contract.json.contract.fullInstallExecutionEnabled, false);

  const fingerprint = await post('/api/openshift-agent/iso/fingerprint', inputBody());
  assert.equal(fingerprint.status, 200);
  assert.equal(fingerprint.json.ok, true);
  assert.match(fingerprint.json.fingerprint, /^[a-f0-9]{64}$/);
});

test('assess + generate + download + cleanup with fixture installer', async () => {
  const body = inputBody();
  const fingerprint = await post('/api/openshift-agent/iso/fingerprint', body);
  body.fingerprint = fingerprint.json.fingerprint;

  const assess = await post('/api/openshift-agent/iso/assess', body);
  assert.equal(assess.status, 200, JSON.stringify(assess.json));
  assert.equal(assess.json.ok, true);

  const generate = await post('/api/openshift-agent/iso/generate', body);
  assert.equal(generate.status, 202, JSON.stringify(generate.json));
  assert.ok(generate.json.installationId);

  let status;
  for (let i = 0; i < 80; i += 1) {
    status = await get(`/api/openshift-agent/iso/status/${generate.json.installationId}`);
    if (['complete', 'failed', 'cancelled'].includes(status.json?.state)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(status.json.state, 'complete', JSON.stringify(status.json));

  const downloadRes = await fetch(`${base()}/api/openshift-agent/iso/download/${generate.json.installationId}`);
  assert.equal(downloadRes.status, 200);
  const bytes = Buffer.from(await downloadRes.arrayBuffer());
  assert.equal(bytes.toString(), 'ENDPOINT_ISO');
  assert.equal(downloadRes.headers.get('x-content-type-options'), 'nosniff');

  // Full install gate stays closed.
  const run = await post('/api/openshift-agent/run', { action: 'image', ...body });
  assert.equal(run.status, 409);
  assert.equal(run.json.code, 'agent-install-execution-not-enabled');

  const cleanup = await post(`/api/openshift-agent/iso/cleanup/${generate.json.installationId}`, {});
  assert.equal(cleanup.status, 200);
  assert.equal(cleanup.json.removed, true);
});

test('generate without credential protection is refused server-side', async () => {
  const emptyAuth = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-iso-ep-unbound-'));
  let unboundServer;
  try {
    unboundServer = await startPreflight({
      env: {
        PREFLIGHT_TOOLS_DIR: toolsDir,
        PREFLIGHT_TOOLS_DOWNLOADS: 'false',
        PREFLIGHT_ISO_DIR: isoDir,
        PREFLIGHT_ISO_INSTALLER_PATH: fixtureInstaller,
        PREFLIGHT_ISO_INSTALLER_VERSION: '4.18.5',
        PREFLIGHT_ISO_RESERVE_BYTES: '1024',
        PREFLIGHT_ISO_PEAK_BYTES: '1024',
        PREFLIGHT_ISO_MAX_BYTES: String(1024 * 1024),
        PREFLIGHT_AUTH_DIR: emptyAuth,
        ADO_PREFLIGHT_TERMINAL_ENABLED: 'false'
      }
    });
    const response = await fetch(`http://127.0.0.1:${unboundServer.port}/api/openshift-agent/iso/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(inputBody())
    });
    const json = await response.json();
    assert.equal(response.status, 409);
    assert.equal(json.code, 'credential-protection-required');
  } finally {
    if (unboundServer) await unboundServer.stop();
    fs.rmSync(emptyAuth, { recursive: true, force: true });
  }
});

test('stale fingerprint and invalid config are refused', async () => {
  const stale = await post('/api/openshift-agent/iso/assess', {
    ...inputBody(),
    fingerprint: '0'.repeat(64)
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, 'configuration-stale');

  const invalid = await post('/api/openshift-agent/iso/assess', {
    ...inputBody(),
    pull_secret: ''
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.code, 'configuration-invalid');
});
