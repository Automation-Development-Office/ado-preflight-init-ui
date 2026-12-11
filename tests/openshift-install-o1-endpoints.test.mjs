/**
 * O1: the real server, with a fake installer binary that records any execution.
 *
 * Starts server.js on a free port (never 8080 or 8099) with a private HOME, an install
 * directory and a bundle directory under a temp folder. Nothing contacts a registry, a cluster
 * or AAP. The fake `openshift-install` writes a marker file if it is ever run: every prepare
 * operation must leave the marker absent.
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

let tmp;
let marker;
let installDir;
let bundleDir;
let preflight;
let withBinary;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o1-install-'));
  marker = path.join(tmp, 'installer-was-run');
  installDir = path.join(tmp, 'agent-install');
  bundleDir = path.join(tmp, 'bundles');
  const fake = path.join(tmp, 'openshift-install');
  fs.writeFileSync(fake, `#!/bin/sh
if [ "$1" = "version" ]; then
  echo "openshift-install 4.18.5"
  exit 0
fi
echo "$@" >> ${marker}
`, { mode: 0o755 });
  // The fake binary is present, so a leak through /run would run it and leave the marker.
  preflight = await startPreflight({
    env: {
      OPENSHIFT_INSTALL_BIN: fake,
      AGENT_INSTALL_DIR: installDir,
      OPENSHIFT_BUNDLE_DIR: bundleDir,
      PREFLIGHT_TOOLS_DIR: path.join(tmp, 'tools'),
      PREFLIGHT_TOOLS_DOWNLOADS: 'false'
    }
  });
  withBinary = preflight;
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
  return { status: response.status, json, buffer, text: buffer.toString('utf8') };
};
const get = async (route) => {
  const response = await fetch(url(route));
  return { status: response.status, json: await response.json() };
};

function assertNoCredentials(text, label) {
  assert.equal(text.includes(PULL_SECRET_AUTH), false, `${label}: pull secret credential`);
  assert.equal(text.includes(SSH_BODY), false, `${label}: ssh key`);
  assert.equal(text.includes(CERT_MARK), false, `${label}: certificate body`);
}

test('GET prerequisites reports what the pod has and never runs anything', async () => {
  const { status, json } = await get('/api/openshift-agent/prerequisites?release=4.18.5&architecture=amd64');
  assert.equal(status, 200);
  const byId = Object.fromEntries(json.checks.map((row) => [row.id, row]));
  assert.equal(byId['openshift-install'].status, 'pass', 'the fake binary is found via tools inventory');
  assert.equal(byId['installer-version'].status, 'pass');
  assert.equal(byId['install-dir'].status, 'pass');
  assert.equal(json.source, 'managed-tools-inventory');
  assert.equal(json.executionEnabled, false);
  assert.match(json.executionReason, /\/api\/openshift-agent\/run|Installation Console/);
  assert.equal(fs.existsSync(marker), false, 'looking for the binary does not execute install actions');
});

test('validate: connected passes; the readiness report says what was and was not checked', async () => {
  const { status, json } = await post('/api/openshift-agent/validate', {
    ...CONNECTED,
    openshift_version: '4.18.5',
    disconnected: false
  });
  assert.equal(status, 200);
  assert.equal(json.valid, true, json.errors.join('\n'));
  assert.equal(json.readiness.mode, 'connected');
  assert.equal(json.readiness.installationReady, false);
  assert.equal(json.readiness.registryContentVerified, false);
  const execution = json.readiness.tiers.find((tier) => tier.id === 'execution');
  assert.equal(execution.rows.find((row) => row.id === 'start').status, 'unavailable');
  assert.equal(json.readiness.executionEnabled, false);
  // ISO path is ready when the inventory sees the version-matched fake installer.
  assert.equal(execution.rows.find((row) => row.id === 'generate-iso').status, 'pass');
  assertNoCredentials(JSON.stringify(json), 'validate connected');
});

test('validate: disconnected reaches the server-side checks and names what is missing', async () => {
  const bad = { ...DISCONNECTED, disconnected_registry: '', additional_trust_bundle: '', openshift_version: '4.18' };
  const { status, json } = await post('/api/openshift-agent/validate', bad);
  assert.equal(status, 200);
  assert.equal(json.valid, false);
  assert.match(json.errors.join('\n'), /mirror registry mappings/i);
  assert.match(json.errors.join('\n'), /exact release/i);
  const config = json.readiness.tiers.find((tier) => tier.id === 'configuration');
  assert.equal(config.status, 'fail');
  assert.ok(config.rows.some((row) => row.id === 'mirror-mappings' && row.status === 'fail'));
  assertNoCredentials(JSON.stringify(json), 'validate disconnected (bad)');

  // The same form, sent as connected, is valid: the mode is what changes the answer.
  assert.equal((await post('/api/openshift-agent/validate', { ...bad, disconnected: false })).json.valid, true);
});

test('validate: the valid disconnected fixture passes configuration; registry tier stays "not checked"', async () => {
  const { json } = await post('/api/openshift-agent/validate', DISCONNECTED);
  assert.equal(json.valid, true, json.errors.join('\n'));
  assert.equal(json.readiness.mode, 'disconnected');
  const registry = json.readiness.tiers.find((tier) => tier.id === 'registry');
  assert.ok(registry.rows.length >= 3 && registry.rows.every((row) => row.status === 'not_checked'));
  assertNoCredentials(JSON.stringify(json), 'validate disconnected (good)');
});

test('generate HTTP responses always withhold secrets (mask query optional)', async () => {
  const masked = await post('/api/openshift-agent/generate?mask=1', DISCONNECTED);
  assert.equal(masked.status, 200);
  assert.equal(masked.json.valid, true);
  assertNoCredentials(masked.text, 'masked generate');
  assert.match(masked.json.installConfig, /imageContentSources:/);
  assert.equal(masked.json.readiness.tiers.find((tier) => tier.id === 'artifacts').rows[0].status, 'pass');

  const plain = await post('/api/openshift-agent/generate', DISCONNECTED);
  assert.equal(plain.status, 200);
  assertNoCredentials(plain.text, 'unmasked query still withholds');
  assert.equal(plain.json.installConfig.includes(PULL_SECRET_AUTH), false);
});

test('generate: a failure returns errors only, never the normalized config', async () => {
  const { status, json, text } = await post('/api/openshift-agent/generate?mask=1', { ...DISCONNECTED, machine_network_cidr: 'bad' });
  assert.equal(status, 400);
  assert.equal(json.valid, false);
  assert.equal('config' in json, false);
  assertNoCredentials(text, 'generate failure');
  const refused = await post('/api/openshift-agent/generate', { ...DISCONNECTED, additional_trust_bundle: '' });
  assert.equal(refused.status, 400);
  assert.match(refused.json.errors.join('\n'), /mirror registry CA/);
});

test('download-sanitized: a ZIP with placeholders only, and the disconnected checks apply to the real input', async () => {
  const ok = await post('/api/openshift-agent/download-sanitized', DISCONNECTED);
  assert.equal(ok.status, 200);
  const everything = ok.buffer.toString('latin1');
  assert.match(everything, /install-config\.yaml/);
  assert.match(everything, /README-SANITIZED\.txt/);
  assertNoCredentials(everything, 'sanitized zip');
  assert.equal(everything.includes('mirror.example.test'), false);
  assert.equal(everything.includes('fixture-cluster'), false);

  const refused = await post('/api/openshift-agent/download-sanitized', { ...DISCONNECTED, disconnected_registry: '' });
  assert.equal(refused.status, 400);
});

test('export-bundle: prepares credential-free files, starts nothing', async () => {
  const refused = await post('/api/openshift-agent/export-bundle', { ...DISCONNECTED, disconnected_registry: '', registry_mode: 'existing' });
  assert.equal(refused.status, 400);
  assert.equal(fs.existsSync(path.join(bundleDir, 'fixture-cluster')), false, 'a refused export writes nothing');

  const secretsDenied = await post('/api/openshift-agent/export-bundle', {
    ...DISCONNECTED,
    registry_mode: 'existing',
    include_secrets: true
  });
  assert.equal(secretsDenied.status, 403);
  assert.equal(secretsDenied.json.code, 'credentials-export-disabled');

  const ok = await post('/api/openshift-agent/export-bundle', { ...DISCONNECTED, registry_mode: 'existing' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.valid, true);
  assert.equal(ok.json.credentials, 'withheld');
  assertNoCredentials(ok.text, 'export response');
  const dir = ok.json.bundle_dir;
  assert.ok(dir.startsWith(bundleDir));
  for (const file of ['install-config.yaml', 'agent-config.yaml', 'imageset-config.yaml', 'FIELD_MANUAL.md', 'manifest.yaml', 'credentials/README.txt']) {
    assert.ok(fs.existsSync(path.join(dir, file)), file);
  }
  assert.equal(fs.existsSync(path.join(dir, 'credentials/pull-secret.json')), false);
  const mode = (file) => fs.statSync(path.join(dir, file)).mode & 0o777;
  assert.equal(mode('install-config.yaml'), 0o640);
  assert.equal(mode('agent-config.yaml'), 0o640);
  const installConfig = fs.readFileSync(path.join(dir, 'install-config.yaml'), 'utf8');
  assert.ok(installConfig.includes('imageContentSources:'));
  assert.equal(installConfig.includes(PULL_SECRET_AUTH), false);
});

test('run: starting the installer is refused with a stable code, and nothing is written or executed', async () => {
  for (const action of ['image', 'pxe', 'install']) {
    const { status, json } = await post('/api/openshift-agent/run', { action, ...DISCONNECTED });
    assert.equal(status, 409, action);
    assert.equal(json.code, 'agent-install-execution-not-enabled');
    assert.equal(json.ok, false);
    assert.match(json.error, /\/api\/openshift-agent\/run|Installation Console|stays closed/);
  }
  // A body cannot switch it on.
  const forced = await post('/api/openshift-agent/run', { action: 'install', ...DISCONNECTED, execution_enabled: true, enabled: true });
  assert.equal(forced.status, 409);
  // Bad action is still a 400 (the contract before the gate is unchanged).
  assert.equal((await post('/api/openshift-agent/run', { action: 'nope' })).status, 400);

  assert.equal(fs.existsSync(marker), false, 'the installer binary was never executed');
  assert.equal(fs.existsSync(installDir) ? fs.readdirSync(installDir).length : 0, 0, 'no install directory was written');
  const job = await get('/api/openshift-agent/run');
  assert.deepEqual(job.json, { running: false, action: '', code: null, dir: '' });
});

test('after every prepare operation: no job, no process, no secret in the server log', async () => {
  const job = await get('/api/openshift-agent/run');
  assert.equal(job.json.running, false);
  assert.equal(fs.existsSync(marker), false);
  assertNoCredentials(withBinary.log(), 'server log');
});

test('Bootstrap is untouched: a Bootstrap request is still judged by Bootstrap, not by the installer', async () => {
  // No Project Git Source URL, so Bootstrap rejects before it starts anything. The point is
  // that the install flag does not change that, and nothing launches the installer.
  const { status, json } = await post('/api/bootstrap', {
    environment: 'o1-test', pre_installs: { openshift_agent_enabled: true, openshift_agent_flag: true },
    openshift: { agent_installer: { ...CONNECTED } }
  });
  assert.ok(status >= 400 && status < 500, `rejected before running (status ${status})`);
  assert.equal(JSON.stringify(json).includes(PULL_SECRET_AUTH), false);
  assert.equal(fs.existsSync(marker), false);
});
