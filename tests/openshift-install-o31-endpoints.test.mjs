/**
 * O3.1: the credentials ZIP through the real server.
 *
 * What is proven: credentials are a per-request boolean; the response says which kind of ZIP it
 * is; nothing is kept (no file in the server's home, install directory or bundle directory);
 * neither the server log nor any error response repeats a credential; a body that is not a form,
 * or is not JSON, gets a fixed message; and the installer gate and the fake installer are untouched.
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o31-install-'));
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

const send = async (route, body, { raw = false } = {}) => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw ? body : JSON.stringify(body)
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, buffer, text: buffer.toString('latin1') };
};

function filesUnder(directory) {
  const found = [];
  if (!fs.existsSync(directory)) return found;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(full));
    else found.push(full);
  }
  return found;
}

test('credentials ZIP: the name, the headers and the contents all say which kind it is', async () => {
  const withheld = await send('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true });
  assert.equal(withheld.status, 200);
  assert.match(withheld.headers.get('content-disposition'), /fixture-cluster-installation-handoff-no-credentials\.zip/);
  assert.equal(withheld.headers.get('x-preflight-credentials'), 'withheld');
  SECRETS.forEach((secret) => assert.equal(withheld.text.includes(secret), false));

  const included = await send('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true, include_secrets: true });
  assert.equal(included.status, 200);
  assert.match(included.headers.get('content-disposition'), /fixture-cluster-installation-handoff-with-credentials\.zip/);
  assert.equal(included.headers.get('x-preflight-credentials'), 'included');
  assert.equal(included.headers.get('cache-control'), 'no-store');
  assert.equal(included.headers.get('pragma'), 'no-cache');
  assert.equal(included.headers.get('x-content-type-options'), 'nosniff');
  // The file name carries nothing but the cluster name and the kind.
  SECRETS.forEach((secret) => assert.equal(included.headers.get('content-disposition').includes(secret), false));
});

test('credentials ZIP: a string, a number or any value other than true does not include them', async () => {
  for (const value of ['true', 'yes', 1, 'on', null, 0]) {
    const response = await send('/api/openshift-agent/handoff-bundle', { ...CONNECTED, include_secrets: value });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-preflight-credentials'), 'withheld', JSON.stringify(value));
    assert.match(response.headers.get('content-disposition'), /no-credentials/);
    SECRETS.forEach((secret) => assert.equal(response.text.includes(secret), false, JSON.stringify(value)));
  }
});

test('credentials ZIP: the server keeps nothing and logs nothing from the request', async () => {
  // A request with credentials, one refused, one that is not a form, one that is not JSON.
  await send('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true, include_secrets: true });
  await send('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true, disconnected_registry: '', include_secrets: true });
  await send('/api/openshift-agent/handoff-bundle', { pull_secret: PULL_SECRET_AUTH, nodes: 5, include_secrets: true });
  await send('/api/openshift-agent/handoff-bundle', `{"pull_secret": "${PULL_SECRET_AUTH}", `, { raw: true });

  // No file anywhere the server writes to: its home, the install directory and the bundle directory.
  assert.deepEqual(filesUnder(bundleDir), []);
  assert.deepEqual(filesUnder(installDir), []);
  for (const file of filesUnder(preflight.home)) {
    const content = fs.readFileSync(file).toString('latin1');
    SECRETS.forEach((secret) => assert.equal(content.includes(secret), false, `${file} holds a credential`));
  }
  // No log line quotes the request.
  const log = preflight.log();
  SECRETS.forEach((secret) => assert.equal(log.includes(secret), false, 'the server log holds a credential'));
  assert.equal(fs.existsSync(marker), false, 'the fake installer never ran');
});

test('credentials ZIP: error responses are fixed text and never echo the body', async () => {
  const notJson = await send('/api/openshift-agent/handoff-bundle', `{"pull_secret": "${PULL_SECRET_AUTH}", `, { raw: true });
  assert.equal(notJson.status, 400);
  SECRETS.forEach((secret) => assert.equal(notJson.text.includes(secret), false));
  assert.match(notJson.text, /not valid JSON/);

  const odd = await send('/api/openshift-agent/handoff-bundle', { pull_secret: PULL_SECRET_AUTH, ssh_public_key: SSH_BODY, nodes: 5 });
  assert.equal(odd.status, 400);
  SECRETS.forEach((secret) => assert.equal(odd.text.includes(secret), false));
  assert.equal(odd.headers.get('cache-control'), 'no-store');

  const refused = await send('/api/openshift-agent/handoff-bundle', { ...DISCONNECTED, disconnected: true, openshift_version: '3.11', include_secrets: true });
  assert.equal(refused.status, 400);
  SECRETS.forEach((secret) => assert.equal(refused.text.includes(secret), false));
  assert.equal(JSON.parse(refused.text).files, undefined);
});

test('the installer gate is unchanged by O3.1', async () => {
  const run = await send('/api/openshift-agent/run', { action: 'image' });
  assert.equal(run.status, 409);
  assert.equal(JSON.parse(run.text).code, 'agent-install-execution-not-enabled');
  assert.equal(fs.existsSync(marker), false);
  assert.deepEqual(filesUnder(installDir), []);
});
