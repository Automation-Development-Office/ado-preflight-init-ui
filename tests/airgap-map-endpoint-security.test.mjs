/**
 * Server-level regression tests for POST /api/airgap-architect/map.
 *
 * These start the real server.js (on a free port that is never 8080 or 8099, with a
 * private HOME and Vault runtime directory) and post sensitive canary values straight to
 * the endpoint. They do not go through the React UI, so they hold for any caller.
 *
 * Both modes are covered: a fake Airgap Architect companion on a local port (companion
 * enabled) and no companion (fallback). The fake companion records what it receives, so
 * the tests also prove no credential is sent to it.
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AIRGAP_PULL_SECRET_PLACEHOLDER,
  AIRGAP_RETURNED_PIECES,
  buildAirgapMapResponse,
  collectSensitiveValues,
  companionOrigin,
  credentialFreeArchitectState,
  redactSshPublicKeys
} from '../src/airgapMapResponse.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'server.js');

// ---- canaries --------------------------------------------------------------------------

const CANARY = {
  pullSecret: '{"auths":{"registry.example.com:5000":{"auth":"Q0FOQVJZUFVMTFNFQ1JFVDEyMzQ1Njc4OTA="}}}',
  pullAuth: 'Q0FOQVJZUFVMTFNFQ1JFVDEyMzQ1Njc4OTA=',
  ssh: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICANARYSSHPUBLICKEYDATA0123456789ab canary@example.com',
  sshBody: 'AAAAC3NzaC1lZDI1NTE5AAAAICANARYSSHPUBLICKEYDATA0123456789ab',
  trustLine: 'MIIDCANARYTRUSTBUNDLELINE0123456789abcdefghijklmnopqrstuvwxyzABCD',
  trust: '-----BEGIN CERTIFICATE-----\nMIIDCANARYTRUSTBUNDLELINE0123456789abcdefghijklmnopqrstuvwxyzABCD\n-----END CERTIFICATE-----',
  privateKeyLine: 'b3BlbnNzaC1rZXktdjEAAAAAFAKECANARYPRIVATEKEYBODY0123456789abcdef',
  privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAAFAKECANARYPRIVATEKEYBODY0123456789abcdef\n-----END OPENSSH PRIVATE KEY-----',
  bmcPassword: 'CanaryBmcPassw0rd!x',
  token: 'sha256~FAKECANARYOPENSHIFTTOKEN0123456789abcdefghij',
  gitToken: 'ghp_FAKECANARYGITTOKEN0123456789abcdefghijklmn',
  urlCredential: 'canaryuser:CanaryUrlPassw0rd'
};
const CANARY_NEEDLES = [
  CANARY.pullAuth, CANARY.sshBody, CANARY.trustLine, CANARY.privateKeyLine, CANARY.bmcPassword,
  'CANARYOPENSHIFTTOKEN', 'CANARYGITTOKEN', 'CanaryUrlPassw0rd', 'CANARYSSHPUBLICKEYDATA',
  'CANARYTRUSTBUNDLELINE', 'CANARYPRIVATEKEYBODY'
];

const MIRRORS = [
  'quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/openshift/release-images',
  'quay.io/openshift-release-dev/ocp-v4.0-art-dev: registry.example.com:5000/openshift/release'
].join('\n');

function agentBody({ method = 'agent', extra = {} } = {}) {
  return {
    deployment_mode: 'disconnected',
    aap: { git_url: `https://${CANARY.urlCredential}@git.example.com/bootstrap.git`, oauth_token: CANARY.token },
    openshift: {
      token: CANARY.token,
      agent_installer: {
        install_method: method,
        cluster_name: 'edge-1',
        base_domain: 'example.com',
        openshift_version: '4.20.8',
        pull_secret: CANARY.pullSecret,
        ssh_public_key: CANARY.ssh,
        additional_trust_bundle: CANARY.trust,
        disconnected_registry: MIRRORS,
        proxy_https: `http://${CANARY.urlCredential}@proxy.example.com:3128`,
        nodes: [{
          hostname: 'master-0', role: 'master', macAddress: '52:54:00:00:00:01',
          bmcIP: '192.0.2.10', bmcPassword: CANARY.bmcPassword
        }],
        autoshift: {
          git_repo_url: `https://${CANARY.urlCredential}@git.example.com/autoshiftv2.git`,
          labels: ['acm: true', 'acm-subscription-name: advanced-cluster-management', 'acm-channel: release-2.17'].join('\n')
        },
        ...extra
      }
    }
  };
}

// ---- process helpers ------------------------------------------------------------------

/** A stand-in for ado-airgap-architect. Records every body it receives. */
async function startFakeCompanion(handler) {
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      received.push({ url: req.url, text });
      handler(req, res, text);
    });
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { port, received, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function post(port, body, { raw = false } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api/airgap-architect/map`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? body : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, text, json };
}

function assertNoCanary(text, where) {
  for (const needle of CANARY_NEEDLES) {
    assert.ok(!String(text).includes(needle), `${where} must not contain a submitted credential (${needle.slice(0, 8)}…)`);
  }
}

// ---- fixtures: one server per mode ----------------------------------------------------

/** Replies like the real companion, but with every unsafe thing a companion could send. */
function leakyCompanionReply(_req, res, requestText) {
  let state = {};
  try { state = JSON.parse(requestText).state || {}; } catch { /* keep empty */ }
  const name = state?.blueprint?.clusterName || 'cluster';
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    ok: true,
    files: {
      'imageset-config.yaml': [
        'apiVersion: mirror.openshift.io/v2alpha1', 'kind: ImageSetConfiguration',
        'metadata:', `  name: ado-airgap-${name}`,
        'mirror:', '  platform:', '    channels:', '    - name: stable-4.20', '      type: ocp',
        '      minVersion: 4.20.0', '      maxVersion: 4.20.0', '    graph: true',
        '  operators: []', '  additionalImages: []',
        'archiveSize: 4', 'storageConfig:', '  registry:', '    imageURL: registry.example.local/ocp-mirror', ''
      ].join('\n'),
      'FIELD_MANUAL.md': `# Field manual for ${name}\n\nRendezvous steps.\n`,
      // Files a companion could add. Neither may come back to the caller.
      'install-config.yaml': `pullSecret: '${CANARY.pullSecret}'\nsshKey: ${CANARY.ssh}\nadditionalTrustBundle: |\n  ${CANARY.trust.replace(/\n/g, '\n  ')}\n`,
      'notes.txt': CANARY.privateKey
    }
  }));
}

let companion;
let withCompanion;
let withoutCompanion;
let withUserinfoCompanion;
let failingCompanion;
let withFailingCompanion;

before(async () => {
  companion = await startFakeCompanion(leakyCompanionReply);
  withCompanion = await startPreflight({ companionUrl: `http://127.0.0.1:${companion.port}` });
  withUserinfoCompanion = await startPreflight({ companionUrl: `http://companionuser:CanaryUrlPassw0rd@127.0.0.1:${companion.port}/some/path?token=CANARYGITTOKEN` });
  withoutCompanion = await startPreflight();
  // A companion that fails and echoes the request it was sent.
  failingCompanion = await startFakeCompanion((_req, res, text) => {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: `could not generate for ${text.slice(0, 400)}`, raw: text }));
  });
  withFailingCompanion = await startPreflight({ companionUrl: `http://127.0.0.1:${failingCompanion.port}` });
});

after(async () => {
  await Promise.all([withCompanion, withUserinfoCompanion, withoutCompanion, withFailingCompanion].filter(Boolean).map((s) => s.stop()));
  await Promise.all([companion, failingCompanion].filter(Boolean).map((c) => c.close()));
});

// ---- endpoint, fallback ---------------------------------------------------------------

test('fallback: no submitted credential appears anywhere in the response or the log', async () => {
  for (const method of ['agent', 'agent_autoshift', 'autoshift_provisioning']) {
    const { status, text } = await post(withoutCompanion.port, agentBody({ method }));
    assert.equal(status, 200, method);
    assertNoCanary(text, `response (${method})`);
  }
  assertNoCanary(withoutCompanion.log(), 'server log');
});

test('fallback: the response holds only the allowlisted fields', async () => {
  const { json } = await post(withoutCompanion.port, agentBody({ method: 'agent_autoshift' }));
  const allowed = [
    'valid', 'errors', 'warnings', 'mode', 'role', 'companion', 'architectUrl', 'architect',
    'imagesetHint', 'imagesetConfigYaml', 'fieldManual', 'autoshiftAirgap', 'installerPieces',
    'remote', 'remoteDiffSummary', 'withheld', 'releasePlan', 'companionReview'
  ];
  assert.deepEqual(Object.keys(json).filter((key) => !allowed.includes(key)), []);
  for (const gone of ['architectState', 'installConfig', 'agentConfig', 'additionalManifests']) {
    assert.ok(!(gone in json), `${gone} is not returned`);
  }
  assert.deepEqual(Object.keys(json.installerPieces).sort(), [...AIRGAP_RETURNED_PIECES].sort());
  assert.equal(json.mode, 'local');
  assert.equal(json.companion.configured, false);
  assert.ok(json.withheld.includes('architectState'));
});

test('fallback: the mapping itself still works (imageset, field manual, AutoShift content)', async () => {
  const { json } = await post(withoutCompanion.port, agentBody({ method: 'agent_autoshift' }));
  assert.match(json.imagesetConfigYaml, /^apiVersion: mirror\.openshift\.io\/v2alpha1/m);
  assert.match(json.imagesetConfigYaml, /name: stable-4\.20/);
  assert.match(json.fieldManual, /ADO Airgap installer pieces — edge-1\.example\.com/);
  assert.equal(json.autoshiftAirgap.autoshift, true);
  assert.equal(json.architect.clusterName, 'edge-1');
  assert.equal(json.architect.version, '4.20.8');
  assert.equal(json.architect.nodeCount, 1);
});

test('fallback: the Agent-Based imageset has no metadata and keeps its supported fields', async () => {
  const { json } = await post(withoutCompanion.port, agentBody({ method: 'agent' }));
  assert.doesNotMatch(json.imagesetConfigYaml, /^metadata:/m);
  assert.ok(!('metadata' in json.imagesetHint));
  assert.match(json.imagesetConfigYaml, /^kind: ImageSetConfiguration$/m);
  assert.match(json.imagesetConfigYaml, /type: ocp/);
  assert.match(json.imagesetConfigYaml, /graph: true/);
  assert.match(json.imagesetConfigYaml, /additionalImages: \[\]/);
  // The release the form named, exactly. Never a 4.20.0 to 4.20.999 range.
  assert.match(json.imagesetConfigYaml, /minVersion: '?4\.20\.8'?/);
  assert.match(json.imagesetConfigYaml, /maxVersion: '?4\.20\.8'?/);
  assert.doesNotMatch(json.imagesetConfigYaml, /4\.20\.999/);
  assert.doesNotMatch(json.imagesetConfigYaml, /storageConfig|skipTLS/);
});

test('a pasted private key or token in an ordinary field is not echoed in errors or warnings', async () => {
  const body = agentBody({
    extra: {
      base_domain: CANARY.privateKey,
      api_vip: CANARY.token,
      rendezvous_ip: CANARY.gitToken,
      cluster_name: `edge ${CANARY.privateKey}`
    }
  });
  const { status, text, json } = await post(withoutCompanion.port, body);
  assert.equal(status, 200);
  assertNoCanary(text, 'response');
  assert.equal(json.valid, false, 'the invalid form is reported as invalid');
  assert.ok(json.errors.length > 0);
  assertNoCanary(withoutCompanion.log(), 'server log');
});

test('malformed JSON containing a credential is not echoed in the error or the log', async () => {
  const broken = `{"openshift":{"agent_installer":{"pull_secret":"${CANARY.pullAuth}", "ssh_public_key": ${CANARY.sshBody} oops`;
  for (const server of [withoutCompanion, withCompanion]) {
    const { status, text, json } = await post(server.port, broken, { raw: true });
    assert.equal(status, 400);
    assert.deepEqual(json.errors, ['The request body is not valid JSON.']);
    // The default parser error quotes ~10 characters around the syntax error, which here is the key.
    assert.ok(!text.includes('AAAAC3Nz'), 'no fragment of the body is quoted');
    assert.ok(!/at JSON\.parse|node_modules/.test(text), 'no stack trace');
    assertNoCanary(text, 'error response');
    assertNoCanary(server.log(), 'server log');
  }
});

// ---- endpoint, companion enabled ------------------------------------------------------

test('companion: no submitted credential appears in the response or the log, whatever the companion returns', async () => {
  const before = companion.received.length;
  for (const method of ['agent', 'agent_autoshift']) {
    const { status, text } = await post(withCompanion.port, agentBody({ method }));
    assert.equal(status, 200, method);
    assertNoCanary(text, `response (${method})`);
  }
  assert.ok(companion.received.length > before, 'the companion was called');
  assertNoCanary(withCompanion.log(), 'server log');
});

test('companion: no credential is sent to the companion', async () => {
  const start = companion.received.length;
  await post(withCompanion.port, agentBody({ method: 'agent_autoshift' }));
  const sent = companion.received.slice(start);
  assert.ok(sent.length > 0);
  for (const request of sent) {
    assert.equal(request.url, '/api/generate');
    assertNoCanary(request.text, 'request to the companion');
    const state = JSON.parse(request.text).state;
    assert.equal(state.blueprint.blueprintPullSecretEphemeral, AIRGAP_PULL_SECRET_PLACEHOLDER);
    assert.equal(state.credentials.sshPublicKey, '');
    assert.equal(state.trust.additionalTrustBundle, '');
    // Everything the companion needs to write an imageset is still there.
    assert.equal(state.blueprint.clusterName, 'edge-1');
    assert.equal(state.version.selectedVersion, '4.20.8');
  }
});

test('companion: its manual is used, its imageset is only a proposal, other files are listed by name only', async () => {
  const { json } = await post(withCompanion.port, agentBody({ method: 'agent_autoshift' }));
  assert.equal(json.mode, 'remote');
  assert.equal(json.companion.configured, true);
  assert.equal(json.companion.origin, `http://127.0.0.1:${companion.port}`);
  assert.match(json.fieldManual, /Field manual for edge-1/);
  // The final imageset is Preflight's. The companion proposed 4.20.0 to 4.20.0; the form says 4.20.8.
  assert.match(json.imagesetConfigYaml, /stable-4\.20/);
  assert.match(json.imagesetConfigYaml, /minVersion: '?4\.20\.8'?/);
  assert.doesNotMatch(json.imagesetConfigYaml, /4\.20\.0\b/);
  assert.equal(json.companionReview.authoritative, 'preflight');
  assert.equal(json.companionReview.status, 'conflicts');
  assert.ok(json.companionReview.conflicts.some((item) => item.kind === 'release'));
  assert.deepEqual(json.remote.files.sort(), ['FIELD_MANUAL.md', 'imageset-config.yaml', 'install-config.yaml', 'notes.txt']);
  assert.deepEqual(Object.keys(json.installerPieces).sort(), [...AIRGAP_RETURNED_PIECES].sort());
  assert.ok(!('body' in json.remote), 'the raw companion body is not returned');
  assert.ok(!JSON.stringify(json).includes('sshKey'));
  assert.ok(!JSON.stringify(json).includes('pullSecret'));
});

test('companion: its metadata and storageConfig never reach the final imageset, and are reported', async () => {
  const { json } = await post(withCompanion.port, agentBody({ method: 'agent' }));
  assert.doesNotMatch(json.imagesetConfigYaml, /^metadata:/m);
  assert.doesNotMatch(json.imagesetConfigYaml, /ado-airgap-edge-1/);
  assert.doesNotMatch(json.imagesetConfigYaml, /storageConfig|imageURL/);
  assert.match(json.imagesetConfigYaml, /^archiveSize: 4$/m);
  assert.ok(json.warnings.some((message) => /storageConfig/.test(message) && /metadata/.test(message)), 'the companion fields are reported');
  assert.deepEqual(json.companionReview.unsupportedTopLevel.sort(), ['metadata', 'storageConfig']);
});

test('companion: an address with credentials, a path and a query is reduced to its origin', async () => {
  const { text, json } = await post(withUserinfoCompanion.port, agentBody({ method: 'agent' }));
  assertNoCanary(text, 'response');
  assert.ok(!text.includes('companionuser'));
  assert.ok(!text.includes('/some/path'));
  assert.equal(json.companion.origin, `http://127.0.0.1:${companion.port}`);
  assert.equal(json.architectUrl, json.companion.origin);
  assertNoCanary(withUserinfoCompanion.log(), 'server log');
  assert.ok(!withUserinfoCompanion.log().includes('companionuser'));
});

test('companion that fails and echoes the request: the response, warnings and log carry none of it', async () => {
  const { status, text, json } = await post(withFailingCompanion.port, agentBody({ method: 'agent' }));
  assert.equal(status, 200);
  assertNoCanary(text, 'response');
  assert.equal(json.remote.ok, false);
  assert.equal(json.remote.status, 500);
  assert.ok(json.warnings.some((message) => /HTTP 500/.test(message)));
  assert.ok(!('body' in json.remote));
  assertNoCanary(withFailingCompanion.log(), 'server log');
  for (const request of failingCompanion.received) assertNoCanary(request.text, 'request to the companion');
});

test('an unreachable companion is reported without echoing the request', async () => {
  const dead = await freePort();
  const server = await startPreflight({ companionUrl: `http://127.0.0.1:${dead}` });
  try {
    const { status, text, json } = await post(server.port, agentBody({ method: 'agent' }));
    assert.equal(status, 200);
    assertNoCanary(text, 'response');
    assert.equal(json.remote.ok, false);
    assert.ok(json.warnings.some((message) => /companion generate failed/.test(message)));
    assertNoCanary(server.log(), 'server log');
  } finally {
    await server.stop();
  }
});

// ---- the existing installer workflow is untouched -------------------------------------

test('the authorized installer artifact path is not changed by this boundary', () => {
  const server = fs.readFileSync(SERVER, 'utf8');
  const start = server.indexOf("app.post('/api/openshift-agent/generate'");
  assert.ok(start > 0);
  const handler = server.slice(start, server.indexOf('\napp.', start + 10));
  assert.doesNotMatch(handler, /airgapMapResponse|buildAirgapMapResponse|collectSensitiveValues/);
  // The generator still produces the install-config with the credentials; the map does not use its output.
  const document = fs.readFileSync(new URL('../src/installConfigDocument.mjs', import.meta.url), 'utf8');
  assert.match(document, /pullSecret: config\.pull_secret/);
});

// ---- unit level: the allowlist builder -------------------------------------------------

test('buildAirgapMapResponse copies only named fields and refuses a surviving credential', () => {
  const secrets = collectSensitiveValues(agentBody());
  assert.ok(secrets.includes(CANARY.pullSecret));
  assert.ok(secrets.includes(CANARY.ssh));
  assert.ok(secrets.includes(CANARY.bmcPassword));
  const response = buildAirgapMapResponse({
    valid: true,
    errors: [`bad value ${CANARY.ssh}`],
    warnings: [`see ${CANARY.pullSecret}`],
    mode: 'local',
    architectState: { blueprint: { clusterName: 'edge-1', blueprintPullSecretEphemeral: CANARY.pullSecret } },
    imagesetConfigYaml: 'apiVersion: mirror.openshift.io/v2alpha1\nkind: ImageSetConfiguration\n',
    fieldManual: `# manual\n${CANARY.privateKey}\n`,
    companion: { configured: false, origin: null },
    // fields that must never be copied through
    installConfig: CANARY.pullSecret,
    agentConfig: CANARY.pullSecret
  }, secrets);
  assertNoCanary(JSON.stringify(response), 'allowlisted response');
  assert.ok(!('installConfig' in response));
  assert.equal(response.fieldManual, '', 'a file that holds a private key is withheld whole');
  assert.ok(response.warnings.some((message) => /FIELD_MANUAL\.md was withheld/.test(message)));
});

test('credentialFreeArchitectState drops the three credentials and scrubs URL credentials', () => {
  const state = {
    blueprint: { clusterName: 'edge-1', blueprintPullSecretEphemeral: CANARY.pullSecret },
    credentials: { sshPublicKey: CANARY.ssh, pullSecret: CANARY.pullSecret },
    trust: { additionalTrustBundle: CANARY.trust },
    globalStrategy: { proxy: { httpsProxy: `http://${CANARY.urlCredential}@proxy.example.com:3128` } }
  };
  const clean = credentialFreeArchitectState(state);
  assertNoCanary(JSON.stringify(clean), 'state sent to the companion');
  assert.equal(clean.blueprint.clusterName, 'edge-1');
  assert.deepEqual(clean.credentials, { sshPublicKey: '' });
  assert.equal(JSON.stringify(state).includes(CANARY.pullAuth), true, 'the input is not mutated');
});

test('companionOrigin and redactSshPublicKeys', () => {
  assert.equal(companionOrigin('http://u:p@host.example:8081/x?y=1'), 'http://host.example:8081');
  assert.equal(companionOrigin('ftp://host'), null);
  assert.equal(companionOrigin('not a url'), null);
  assert.equal(companionOrigin(''), null);
  assert.ok(!redactSshPublicKeys(`key: ${CANARY.ssh} end`).includes(CANARY.sshBody));
});
