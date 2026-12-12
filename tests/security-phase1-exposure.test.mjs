/**
 * Phase 1 security hardening — plaintext credential exposure closures.
 * Synthetic markers only; no real cluster credentials.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startPreflight } from './helpers/preflightServer.mjs';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const root = fileURLToPath(new URL('..', import.meta.url));
const SYNTH = 'SYNTH-PHASE1-KUBECONFIG-MARKER-9f3a';
const SYNTH_PW = 'SYNTH-PHASE1-KUBEADMIN-PW-7c2e';

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('UI source blocks install auth downloads and Pod Terminal; keeps intentional With Secrets JSON', () => {
  const app = read('src/App.jsx');
  const iso = read('src/InstallIsoConsole.jsx');
  assert.doesNotMatch(app, /Download kubeconfig/);
  assert.doesNotMatch(app, /Download kubeadmin password/);
  assert.match(app, /Download JSON — With Secrets/);
  assert.match(app, /JSON_EXPORT_WITH_SECRETS_CONFIRM/);
  assert.doesNotMatch(app, /PodTerminal/);
  assert.doesNotMatch(app, /eventKey="terminal"/);
  assert.doesNotMatch(iso, /install-iso-kubeconfig/);
  assert.doesNotMatch(iso, /downloadSecret|downloadKubeconfig/);
  assert.doesNotMatch(read('src/InstallHandoffPanels.jsx'), /handoff-secrets"/);
});

test('legacy plaintext agent download is retired (410)', async () => {
  const server = await startPreflight({});
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const response = await fetch(`${base}/api/openshift-agent/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cluster_name: 'x', pull_secret: '{"auths":{}}' })
    });
    assert.equal(response.status, 410);
    const body = await response.json();
    assert.equal(body.code, 'plaintext-agent-download-retired');
  } finally {
    await server.stop();
  }
});

test('server rejects terminal shell, plaintext auth download, and secret handoff', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-phase1-'));
  process.env.PREFLIGHT_ISO_DIR = path.join(tmp, 'installations');
  process.env.PREFLIGHT_TOOLS_DIR = path.join(tmp, 'tools');
  process.env.PREFLIGHT_TOOLS_DOWNLOADS = 'false';
  process.env.ADO_PREFLIGHT_TERMINAL_ENABLED = 'true';
  process.env.ADO_PREFLIGHT_TERMINAL_PIPE = 'true';

  const server = await startPreflight({});
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const status = await fetch(`${base}/api/terminal/status`).then((r) => r.json());
    assert.equal(status.available, false);

    const id = 'iso-synth-phase1';
    const authDir = path.join(tmp, 'installations', id, 'work', 'auth');
    fs.mkdirSync(authDir, { recursive: true });
    fs.writeFileSync(path.join(authDir, 'kubeconfig'), SYNTH);
    fs.writeFileSync(path.join(authDir, 'kubeadmin-password'), SYNTH_PW);
    fs.writeFileSync(path.join(tmp, 'installations', id, 'meta.json'), JSON.stringify({
      installationId: id,
      state: 'complete',
      media: 'iso'
    }));

    const kc = await fetch(`${base}/api/openshift-agent/iso/${id}/artifact/kubeconfig`);
    assert.equal(kc.status, 410);
    assert.doesNotMatch(await kc.text(), new RegExp(SYNTH));

    const pw = await fetch(`${base}/api/openshift-agent/iso/${id}/artifact/kubeadmin-password`);
    assert.equal(pw.status, 410);
    assert.doesNotMatch(await pw.text(), new RegExp(SYNTH_PW));

    const handoff = await fetch(`${base}/api/openshift-agent/handoff-bundle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ include_secrets: true, agent_installer: { cluster_name: 'x' } })
    });
    assert.equal(handoff.status, 403);
    assert.match(await handoff.text(), /credentials-export-disabled|Credential-containing/i);
  } finally {
    await server.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
    delete process.env.ADO_PREFLIGHT_TERMINAL_ENABLED;
    delete process.env.ADO_PREFLIGHT_TERMINAL_PIPE;
  }
});

test('terminal WebSocket cannot execute commands', async () => {
  const server = await startPreflight({});
  try {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/terminal/ws`);
      let sawData = false;
      const timer = setTimeout(() => {
        try { ws.terminate(); } catch { /* ignore */ }
        reject(new Error('websocket did not close'));
      }, 5000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'input', data: `echo ${SYNTH}\n` }));
      });
      ws.on('message', () => { sawData = true; });
      ws.on('close', (code) => {
        clearTimeout(timer);
        assert.equal(code, 4403);
        assert.equal(sawData, false);
        resolve();
      });
      ws.on('error', () => {});
    });
  } finally {
    await server.stop();
  }
});
