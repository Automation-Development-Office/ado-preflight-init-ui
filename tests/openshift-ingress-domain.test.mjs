/**
 * "Detect from cluster" for the OpenShift Apps Domain: the read-only detector and the server
 * endpoint POST /api/openshift/ingress-domain.
 *
 * The endpoint tests run the real server.js against a fake OpenShift API over HTTPS (a throwaway
 * self-signed certificate; the request skips verification the way the form's "skip TLS" setting
 * does). The fake records every request, so they prove what detection sends: GET only, the token
 * only in the Authorization header, nothing created, and nothing secret returned or logged.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import {
  CONSOLE_ROUTE_PATH,
  INGRESS_DOMAIN_PATH,
  appsDomainFromConsoleHost,
  detectIngressDomain
} from '../src/ocpIngressDomain.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';

const TOKEN = 'sha256~FAKECANARYINGRESSTOKEN0123456789abcdefghijk';

/* ------------------------------------------------------------ the detector */

function fakeGet(table) {
  const calls = [];
  const get = async (apiPath) => {
    calls.push(apiPath);
    return apiPath in table ? table[apiPath] : { ok: false, kind: 'not_found', status: 404 };
  };
  return { get, calls };
}

test('the cluster ingress configuration is the preferred answer', async () => {
  const { get, calls } = fakeGet({
    [INGRESS_DOMAIN_PATH]: { ok: true, body: { spec: { domain: 'apps.ocp-dev.dev.rhlab' } } }
  });
  const result = await detectIngressDomain({ get });
  assert.equal(result.status, 'found');
  assert.equal(result.domain, 'apps.ocp-dev.dev.rhlab');
  assert.equal(result.source, 'ingress-config');
  assert.deepEqual(calls, [INGRESS_DOMAIN_PATH], 'the second read is not made when the first answered');
});

test('when the ingress configuration is not readable, the console route gives the same domain', async () => {
  const { get, calls } = fakeGet({
    [INGRESS_DOMAIN_PATH]: { ok: false, kind: 'forbidden', status: 403 },
    [CONSOLE_ROUTE_PATH]: { ok: true, body: { spec: { host: 'console-openshift-console.apps.ocp-dev.dev.rhlab' } } }
  });
  const result = await detectIngressDomain({ get });
  assert.equal(result.status, 'found');
  assert.equal(result.domain, 'apps.ocp-dev.dev.rhlab');
  assert.equal(result.source, 'console-route');
  assert.deepEqual(calls, [INGRESS_DOMAIN_PATH, CONSOLE_ROUTE_PATH]);
});

test('permission denied on both reads is "denied", with a way forward, and no domain', async () => {
  const { get } = fakeGet({
    [INGRESS_DOMAIN_PATH]: { ok: false, kind: 'forbidden', status: 403 },
    [CONSOLE_ROUTE_PATH]: { ok: false, kind: 'forbidden', status: 403 }
  });
  const result = await detectIngressDomain({ get });
  assert.equal(result.status, 'denied');
  assert.equal(result.domain, '');
  assert.match(result.message, /not allowed/i);
  assert.match(result.message, /Type the apps domain/i);
});

test('a rejected token stops at the first read and is reported as such', async () => {
  const { get, calls } = fakeGet({ [INGRESS_DOMAIN_PATH]: { ok: false, kind: 'unauthorized', status: 401 } });
  const result = await detectIngressDomain({ get });
  assert.equal(result.status, 'unauthorized');
  assert.match(result.message, /token was rejected/i);
  assert.deepEqual(calls, [INGRESS_DOMAIN_PATH]);
});

test('an API that cannot be reached is "unreachable", not "no domain"', async () => {
  for (const kind of ['network', 'timeout', 'tls']) {
    const { get, calls } = fakeGet({ [INGRESS_DOMAIN_PATH]: { ok: false, kind } });
    const result = await detectIngressDomain({ get });
    assert.equal(result.status, 'unreachable', kind);
    assert.equal(result.domain, '');
    assert.deepEqual(calls, [INGRESS_DOMAIN_PATH], `${kind}: no second request to a cluster that did not answer`);
  }
});

test('an answer with no usable domain is "unavailable", never a guess', async () => {
  const empty = await detectIngressDomain({ get: fakeGet({
    [INGRESS_DOMAIN_PATH]: { ok: true, body: { spec: {} } },
    [CONSOLE_ROUTE_PATH]: { ok: true, body: { spec: { host: 'something-else.example.test' } } }
  }).get });
  assert.equal(empty.status, 'unavailable');
  assert.equal(empty.domain, '');

  const junk = await detectIngressDomain({ get: fakeGet({
    [INGRESS_DOMAIN_PATH]: { ok: true, body: { spec: { domain: 'not a domain' } } },
    [CONSOLE_ROUTE_PATH]: { ok: false, kind: 'not_found', status: 404 }
  }).get });
  assert.equal(junk.status, 'unavailable');
  assert.equal((await detectIngressDomain({})).status, 'unavailable');
});

test('only the console route host is trusted to name the apps domain', () => {
  assert.equal(appsDomainFromConsoleHost('console-openshift-console.apps.x.example.test'), 'apps.x.example.test');
  assert.equal(appsDomainFromConsoleHost('console-openshift-console.'), '');
  assert.equal(appsDomainFromConsoleHost('other.apps.x.example.test'), '');
});

test('the detector reads two fixed paths and nothing else', () => {
  assert.equal(INGRESS_DOMAIN_PATH, '/apis/config.openshift.io/v1/ingresses/cluster');
  assert.equal(CONSOLE_ROUTE_PATH, '/apis/route.openshift.io/v1/namespaces/openshift-console/routes/console');
  const source = fs.readFileSync(new URL('../src/ocpIngressDomain.mjs', import.meta.url), 'utf8');
  assert.equal(/selfSubjectAccessReview|method:|POST|PUT|PATCH|DELETE/.test(source.replace(/\/\*[\s\S]*?\*\//g, '')), false);
});

test('the server endpoint is GET-only through the transport, and never logs or returns the token', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.post('/api/openshift/ingress-domain'");
  const end = server.indexOf("app.post('/api/openshift/virt-discovery'", start);
  assert.ok(start > 0 && end > start, 'handler found');
  const handler = server.slice(start, end);
  assert.match(handler, /const \{ get \} = createOpenshiftTransport\(/);
  assert.match(handler, /detectIngressDomain\(\{ get \}\)/);
  assert.doesNotMatch(handler, /selfSubjectAccessReview|openshiftApiSendJson|method:\s*['"](POST|PUT|PATCH|DELETE)/i);
  assert.doesNotMatch(handler, /event\([^)]*token/i);
  assert.doesNotMatch(handler, /res\.json\([^)]*token/i);
});

/* ------------------------------------------------------ the real endpoint */

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingress-domain-cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;

async function startFakeApi(behaviour) {
  const requests = [];
  const server = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
  }, (req, res) => {
    requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization || '' });
    const result = behaviour(req.url);
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body ?? {}));
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { port, requests, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}

let preflight;
before(async () => { if (haveCert) preflight = await startPreflight(); });
after(async () => {
  if (preflight) await preflight.stop();
  fs.rmSync(certDir, { recursive: true, force: true });
});

async function detect(body) {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift/ingress-domain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, json: await response.json() };
}

test('endpoint: permission granted returns the domain; one GET, token only in the header', { skip: !haveCert }, async () => {
  const api = await startFakeApi((url) => (
    url === INGRESS_DOMAIN_PATH ? { status: 200, body: { spec: { domain: 'apps.ocp-dev.dev.rhlab' } } } : { status: 404, body: {} }
  ));
  try {
    const { status, json } = await detect({ api_host: `https://127.0.0.1:${api.port}`, token: TOKEN, skip_tls_verify: true });
    assert.equal(status, 200);
    assert.equal(json.status, 'found');
    assert.equal(json.domain, 'apps.ocp-dev.dev.rhlab');
    assert.equal(json.source, 'ingress-config');
    assert.deepEqual(api.requests.map((request) => `${request.method} ${request.url}`), [`GET ${INGRESS_DOMAIN_PATH}`]);
    assert.equal(api.requests[0].authorization, `Bearer ${TOKEN}`);
    assert.ok(!JSON.stringify(json).includes(TOKEN), 'the token is not returned');
    assert.ok(!preflight.log().includes(TOKEN), 'the token is not logged');
  } finally {
    await api.close();
  }
});

test('endpoint: permission denied is a state, not an error, and nothing but GETs are sent', { skip: !haveCert }, async () => {
  const api = await startFakeApi(() => ({ status: 403, body: { message: 'forbidden' } }));
  try {
    const { status, json } = await detect({ api_host: `https://127.0.0.1:${api.port}`, token: TOKEN, skip_tls_verify: true });
    assert.equal(status, 200);
    assert.equal(json.status, 'denied');
    assert.equal(json.domain, '');
    assert.ok(api.requests.length >= 1);
    assert.ok(api.requests.every((request) => request.method === 'GET'));
    assert.ok(!JSON.stringify(json).includes(TOKEN));
    assert.ok(!preflight.log().includes('CANARYINGRESSTOKEN'));
  } finally {
    await api.close();
  }
});

test('endpoint: a rejected token and an unreachable cluster are reported as what they are', { skip: !haveCert }, async () => {
  const rejecting = await startFakeApi(() => ({ status: 401, body: {} }));
  try {
    const { json } = await detect({ api_host: `https://127.0.0.1:${rejecting.port}`, token: TOKEN, skip_tls_verify: true });
    assert.equal(json.status, 'unauthorized');
  } finally {
    await rejecting.close();
  }
  const closedPort = await freePort();
  const { json } = await detect({ api_host: `https://127.0.0.1:${closedPort}`, token: TOKEN, skip_tls_verify: true });
  assert.equal(json.status, 'unreachable');
});

test('endpoint: the API address and a token are required, and a request without them reaches no cluster', { skip: !haveCert }, async () => {
  const missingToken = await detect({ api_host: 'https://127.0.0.1:1', token: '' });
  assert.equal(missingToken.status, 400);
  const missingHost = await detect({ api_host: '', token: TOKEN });
  assert.equal(missingHost.status, 400);
});
