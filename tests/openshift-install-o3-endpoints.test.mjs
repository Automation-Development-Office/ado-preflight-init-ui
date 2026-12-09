/**
 * O3: the real server, with a fake `openshift-install` that records any execution.
 *
 * Starts server.js on a free port (never 8080 or 8099) with a private install directory and
 * bundle directory. The handoff routes build everything in memory: the bundle directory must
 * stay empty, the fake installer must never run, and POST /api/openshift-agent/run must still
 * answer 409 before it writes anything.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startPreflight } from './helpers/preflightServer.mjs';

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const readJson = (name) => JSON.parse(fs.readFileSync(new URL(name, FIXTURES), 'utf8'));
const CONNECTED = readJson('connected-4.18.input.json');
const DISCONNECTED = readJson('disconnected-4.18.5.input.json');
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';
const CERT_MARK = fs.readFileSync(new URL('mirror-ca.synthetic.pem', FIXTURES), 'utf8').split('\n')[3];
const SECRETS = [PULL_SECRET_AUTH, SSH_BODY, CERT_MARK];

let tmp;
let marker;
let installDir;
let bundleDir;
let preflight;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o3-install-'));
  marker = path.join(tmp, 'installer-was-run');
  installDir = path.join(tmp, 'agent-install');
  bundleDir = path.join(tmp, 'bundles');
  const fake = path.join(tmp, 'openshift-install');
  fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> ${marker}\n`, { mode: 0o755 });
  preflight = await startPreflight({
    env: { OPENSHIFT_INSTALL_BIN: fake, AGENT_INSTALL_DIR: installDir, OPENSHIFT_BUNDLE_DIR: bundleDir }
  });
});

after(async () => {
  if (preflight) await preflight.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const url = (route) => `http://127.0.0.1:${preflight.port}${route}`;
const post = async (route, body) => {
  const response = await fetch(url(route), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buffer.toString('utf8')); } catch { /* binary */ }
  return { status: response.status, headers: response.headers, json, buffer, text: buffer.toString('latin1') };
};

/** Names and contents of a ZIP that stores entries uncompressed (the one createZip writes). */
function readZip(buffer) {
  const files = {};
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    assert.equal(method, 0, 'stored, not compressed');
    files[name] = buffer.toString('utf8', offset + 30 + nameLength + extraLength, offset + 30 + nameLength + extraLength + size);
    offset += 30 + nameLength + extraLength + size;
  }
  return files;
}

const state = (handoff, id) => handoff.capabilities.find((item) => item.id === id)?.state;

test('validate: returns the capability model next to the O1 readiness, unchanged', async () => {
  const { status, json, text } = await post('/api/openshift-agent/validate', { ...CONNECTED, disconnected: false });
  assert.equal(status, 200);
  assert.equal(json.valid, true, (json.errors || []).join('\n'));
  assert.equal(json.readiness.installationReady, false, 'O1 readiness is still there');
  assert.ok(json.readiness.tiers.length === 6);
  assert.equal(state(json.handoff, 'cluster'), 'ready');
  assert.equal(state(json.handoff, 'nodes'), 'not_verified');
  assert.equal(state(json.handoff, 'artifacts'), 'ready');
  assert.equal(state(json.handoff, 'iso'), 'needs_external_action');
  assert.equal(state(json.handoff, 'execution'), 'blocked');
  assert.equal(json.handoff.summary.installationReady, false);
  const installer = json.handoff.artifacts.find((item) => item.id === 'tool-openshift-install');
  assert.equal(installer.status, 'referenced', 'the pod\'s fake binary is found, and only referenced');
  SECRETS.forEach((secret) => assert.equal(text.includes(secret), false));
  assert.equal(fs.existsSync(marker), false);
});

test('validate: a broken form still answers 200 with the blocked model and names the cause', async () => {
  const { status, json, text } = await post('/api/openshift-agent/validate', { ...DISCONNECTED, additional_trust_bundle: '' });
  assert.equal(status, 200);
  assert.equal(json.valid, false);
  assert.equal(state(json.handoff, 'disconnected'), 'needs_configuration');
  assert.equal(state(json.handoff, 'artifacts'), 'blocked');
  assert.equal(json.handoff.summary.canExportBundle, false);
  SECRETS.forEach((secret) => assert.equal(text.includes(secret), false));
});

test('generate: carries the same model; the real files still hold the secret, the model never does', async () => {
  const masked = await post('/api/openshift-agent/generate?mask=1', DISCONNECTED);
  assert.equal(masked.status, 200);
  assert.equal(state(masked.json.handoff, 'artifacts'), 'ready');
  assert.equal(state(masked.json.handoff, 'disconnected'), 'needs_external_action');
  SECRETS.forEach((secret) => assert.equal(masked.text.includes(secret), false, 'masked response'));

  const plain = await post('/api/openshift-agent/generate', DISCONNECTED);
  assert.equal(plain.status, 200);
  assert.ok(plain.json.installConfig.includes(PULL_SECRET_AUTH));
  assert.equal(JSON.stringify(plain.json.handoff).includes(PULL_SECRET_AUTH), false);
  assert.equal(JSON.stringify(plain.json.handoff).includes(SSH_BODY), false);
  assert.deepEqual(plain.json.handoff.summary, masked.json.handoff.summary, 'masking does not change the model');
});

test('handoff-bundle: a ZIP built in memory, credentials withheld by default', async () => {
  const response = await post('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-disposition'), /fixture-cluster-installation-handoff-no-credentials\.zip/);
  const files = readZip(response.buffer);
  assert.ok('HANDOFF.md' in files && 'READINESS.md' in files && 'handoff-manifest.yaml' in files);
  assert.ok('config/install-config.redacted.yaml' in files);
  assert.equal('config/install-config.yaml' in files, false);
  assert.equal('credentials/pull-secret.json' in files, false);
  SECRETS.forEach((secret) => assert.equal(response.text.includes(secret), false, 'withheld bundle'));
  assert.equal(fs.existsSync(bundleDir) ? fs.readdirSync(bundleDir).length : 0, 0, 'nothing was written to the bundle directory');
  assert.equal(fs.existsSync(installDir), false, 'no install directory was created');
  assert.equal(fs.existsSync(marker), false);
});

test('handoff-bundle: credentials only when include_secrets is true, and only in the named files', async () => {
  const response = await post('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true, include_secrets: true });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /fixture-cluster-installation-handoff-with-credentials\.zip/);
  const files = readZip(response.buffer);
  assert.ok(files['config/install-config.yaml'].includes(PULL_SECRET_AUTH));
  assert.ok(files['credentials/pull-secret.json'].includes(PULL_SECRET_AUTH));
  const allowed = new Set(['config/install-config.yaml', 'credentials/pull-secret.json', 'trust/additional-trust-bundle.pem']);
  for (const [name, content] of Object.entries(files)) {
    if (allowed.has(name)) continue;
    SECRETS.forEach((secret) => assert.equal(content.includes(secret), false, `${name} must not hold a credential`));
  }
  assert.equal(fs.existsSync(marker), false);
});

test('handoff-bundle: the bundle matches the preview for the same form', async () => {
  const generated = await post('/api/openshift-agent/generate', DISCONNECTED);
  const bundle = readZip((await post('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true, include_secrets: true })).buffer);
  assert.equal(bundle['config/install-config.yaml'], generated.json.installConfig);
  assert.equal(bundle['config/agent-config.yaml'], generated.json.agentConfig);
  assert.equal(bundle['mirror/imageset-config.yaml'], generated.json.artifacts.imageset);
  // Same transfer notes, minus the one checksum line that would fingerprint the credential-bearing file.
  const realChecksum = generated.json.artifacts.checksums['install-config.yaml'];
  assert.equal(bundle['mirror/TRANSFER.md'], generated.json.artifacts.transfer.split('\n').filter((line) => !line.includes(realChecksum)).join('\n'));
});

test('handoff-bundle: connected install with no executable imageset still produces a bundle', async () => {
  const response = await post('/api/openshift-agent/handoff-bundle', { ...CONNECTED, disconnected: false });
  assert.equal(response.status, 200, 'the existing export-bundle refuses this; the handoff does not');
  const files = readZip(response.buffer);
  assert.equal('mirror/imageset-config.yaml' in files, false);
  assert.match(files['READINESS.md'], /planning file and no executable mirror plan/);
  assert.match(files['HANDOFF.md'], /imageset-config\.yaml \| Missing/);
});

test('handoff-bundle: an invalid form is refused with errors only', async () => {
  const bad = await post('/api/openshift-agent/handoff-bundle', { ...CONNECTED, pull_secret: '' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.valid, false);
  assert.ok(bad.json.errors.length > 0);
  assert.equal('config' in bad.json, false);
  assert.equal('files' in bad.json, false);
  SECRETS.forEach((secret) => assert.equal(bad.text.includes(secret), false));
  const noMirror = await post('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true, disconnected_registry: '' });
  assert.equal(noMirror.status, 400);
});

test('nothing in O3 started the installer, and run is still gated before it writes anything', async () => {
  const run = await post('/api/openshift-agent/run', { ...CONNECTED, action: 'image' });
  assert.equal(run.status, 409);
  assert.equal(run.json.code, 'agent-install-execution-not-enabled');
  for (const action of ['pxe', 'install']) {
    assert.equal((await post('/api/openshift-agent/run', { ...CONNECTED, action })).status, 409);
  }
  assert.equal(fs.existsSync(marker), false, 'the fake openshift-install was never run');
  assert.equal(fs.existsSync(installDir), false, 'no install directory was written');
  const status = await (await fetch(url('/api/openshift-agent/run'))).json();
  assert.equal(status.running, false);
});
