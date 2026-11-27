/**
 * Phase 2: OpenShift Virtualization discovery and permission verification.
 *
 * The transport, discovery runner and permission runner are driven against a fake
 * cluster injected through the transport's `request` option. That records every
 * request actually made, so "GET only" and "SSAR is the only POST" are proven on
 * real requests, not by reading source. No network, no cluster.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

import {
  ERROR_KIND,
  SSAR_PATH,
  buildSsarBody,
  createOpenshiftTransport,
  isApprovedSsarBody,
  safeApiHost
} from '../src/ocpApiTransport.mjs';
import { runVirtDiscovery, runVirtualizationCheck } from '../src/ocpVirtApi.mjs';
import {
  interpretAccessReview,
  requiredVmPermissions,
  runPermissionVerification,
  summarizePermissions
} from '../src/ocpVirtPermissions.mjs';
import {
  connectionFingerprint,
  newSessionSalt,
  permissionResultMatches,
  resultIsCurrent,
  scopeStatus
} from '../src/ocpVirtFreshness.mjs';
import {
  PROVENANCE,
  discoverySummary,
  discoveryUsable,
  fieldProvenance,
  imageReadinessSuffix,
  namespaceDetails,
  permissionView,
  readinessView
} from '../src/ocpVirtDiscoveryView.mjs';
import { cleanNamespaceList, PERMISSION_STATE as P } from '../src/ocpVirtResourceStates.mjs';
import { virtStep4Mode } from '../src/openshiftVirtStep4.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...parts) => fs.readFileSync(path.join(HERE, '..', ...parts), 'utf8');
/** Code without comments, so a doc comment that names localStorage does not look like a use of it. */
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const TOKEN = 'sha256~SECRET-TOKEN-VALUE-1234567890';
const API = 'https://api.cluster.example:6443';

/* ------------------------------------------------------------- Fake cluster */

const group = (name, preferred, versions = [preferred]) => ({
  name,
  preferredVersion: { version: preferred },
  versions: versions.map((version) => ({ version }))
});

const ALL_GROUPS = () => [
  group('storage.k8s.io', 'v1'),
  group('cdi.kubevirt.io', 'v1beta1'),
  group('k8s.cni.cncf.io', 'v1'),
  group('instancetype.kubevirt.io', 'v1', ['v1', 'v1beta1']),
  group('kubevirt.io', 'v1'),
  group('operators.coreos.com', 'v1alpha1'),
  group('hco.kubevirt.io', 'v1beta1'),
  group('template.openshift.io', 'v1'),
  group('user.openshift.io', 'v1')
];

const INSTANCETYPE_RESOURCES = [
  'virtualmachineclusterinstancetypes', 'virtualmachineinstancetypes',
  'virtualmachineclusterpreferences', 'virtualmachinepreferences'
];
const SERVED = () => ({
  'storage.k8s.io/v1': ['storageclasses'],
  'cdi.kubevirt.io/v1beta1': ['datasources', 'datavolumes', 'storageprofiles'],
  'k8s.cni.cncf.io/v1': ['network-attachment-definitions'],
  'instancetype.kubevirt.io/v1': INSTANCETYPE_RESOURCES,
  'instancetype.kubevirt.io/v1beta1': INSTANCETYPE_RESOURCES,
  'kubevirt.io/v1': ['virtualmachines', 'kubevirts'],
  'operators.coreos.com/v1alpha1': ['clusterserviceversions'],
  'hco.kubevirt.io/v1beta1': ['hyperconvergeds'],
  'template.openshift.io/v1': ['templates']
});

const meta = (name, extra = {}) => ({ metadata: { name, ...extra.metadata }, ...extra.rest });
const LISTS = () => ({
  namespaces: ['dev', 'prod', 'openshift-cnv'].map((n) => meta(n)),
  storageclasses: [
    { metadata: { name: 'fast', annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } }, provisioner: 'csi.example' },
    { metadata: { name: 'slow' }, provisioner: 'csi.example' }
  ],
  storageprofiles: [{ metadata: { name: 'fast' }, status: { claimPropertySets: [{ accessModes: ['ReadWriteMany'], volumeMode: 'Block' }] } }],
  'network-attachment-definitions': [{ metadata: { name: 'br-ex', namespace: 'dev' } }],
  datasources: [
    { metadata: { name: 'rhel9', labels: { 'instancetype.kubevirt.io/default-preference': 'rhel.9' } }, status: { conditions: [{ type: 'Ready', status: 'True' }] } },
    { metadata: { name: 'rhel8' }, status: { conditions: [{ type: 'Ready', status: 'False' }] } },
    { metadata: { name: 'centos-stream9' } }
  ],
  datavolumes: [meta('golden-dv')],
  persistentvolumeclaims: [meta('golden-pvc')],
  templates: [meta('rhel9-server-small')],
  virtualmachineclusterinstancetypes: [
    { metadata: { name: 'u1.medium' }, spec: { cpu: { guest: 1 }, memory: { guest: '4Gi' } } },
    { metadata: { name: 'u1.large' }, spec: { cpu: { guest: 2 }, memory: { guest: '8Gi' } } }
  ],
  virtualmachineinstancetypes: [{ metadata: { name: 'team-small', namespace: 'dev' } }],
  virtualmachineclusterpreferences: [meta('rhel.9')],
  virtualmachinepreferences: [],
  resourcequotas: [{ metadata: { name: 'q' }, status: { hard: { 'count/virtualmachines.kubevirt.io': '5' }, used: { 'count/virtualmachines.kubevirt.io': '2' } } }],
  limitranges: [meta('lr')],
  virtualmachines: [{ metadata: { name: 'existing-vm' }, status: { printableStatus: 'Running' } }],
  clusterserviceversions: [{ metadata: { name: 'kubevirt-hyperconverged-operator.v4.18.0' }, status: { phase: 'Succeeded' } }],
  hyperconvergeds: [{
    metadata: { name: 'kubevirt-hyperconverged' },
    status: { conditions: [{ type: 'Available', status: 'True' }, { type: 'Progressing', status: 'False' }, { type: 'Degraded', status: 'False' }] }
  }],
  kubevirts: [{
    metadata: { name: 'kubevirt-kubevirt-hyperconverged' },
    status: { conditions: [{ type: 'Available', status: 'True' }, { type: 'Progressing', status: 'False' }, { type: 'Degraded', status: 'False' }] }
  }]
});

const json = (body, status = 200) => ({ status, body });

/**
 * A fake cluster behind the transport's `request`. `override(req)` may answer first.
 * Returns the recorded calls so tests can assert exactly what was sent.
 */
function fakeCluster({ groups = ALL_GROUPS(), served = SERVED(), lists = LISTS(), override, ssar } = {}) {
  const calls = [];
  const answer = (req) => {
    const early = override?.(req);
    if (early) return early;
    const pathname = req.path.split('?')[0];
    if (req.method === 'POST') {
      if (pathname !== SSAR_PATH) return json({}, 404);
      return ssar ? ssar(req.body) : json({ status: { allowed: true } });
    }
    if (pathname === '/version') return json({ gitVersion: 'v1.31.4', platform: 'linux/amd64' });
    if (pathname === '/apis') return json({ groups });
    if (pathname === '/apis/user.openshift.io/v1/users/~') return json({ metadata: { name: 'alice' } });
    const gv = pathname.match(/^\/apis\/([^/]+)\/([^/]+)$/);
    if (gv) {
      const names = served[`${gv[1]}/${gv[2]}`];
      return names ? json({ resources: names.map((name) => ({ name })) }) : json({}, 404);
    }
    if (/^\/api\/v1\/namespaces\/[^/]+$/.test(pathname)) return json({});
    const plural = pathname.split('/').pop();
    return plural in lists ? json({ items: lists[plural] }) : json({}, 404);
  };

  const request = (opts, onResponse) => {
    const req = new EventEmitter();
    let sent = '';
    req.write = (chunk) => { sent += chunk; };
    req.destroy = () => {};
    req.end = () => {
      let body;
      try { body = sent ? JSON.parse(sent) : undefined; } catch { body = undefined; }
      const record = {
        method: opts.method, path: opts.path, headers: opts.headers, body, rejectUnauthorized: opts.rejectUnauthorized
      };
      calls.push(record);
      const reply = answer(record);
      queueMicrotask(() => {
        if (reply.networkError) { req.emit('error', Object.assign(new Error('boom'), { code: reply.networkError })); return; }
        if (reply.timeout) { req.emit('timeout'); return; }
        const res = new EventEmitter();
        res.statusCode = reply.status;
        onResponse(res);
        res.emit('data', reply.raw ?? JSON.stringify(reply.body ?? {}));
        res.emit('end');
      });
    };
    return req;
  };
  return { request, calls };
}

const transportFor = (cluster, options = {}) => createOpenshiftTransport({
  apiHost: API, token: TOKEN, request: cluster.request, ...options
});

const discover = async (cluster, options = {}) => {
  const { get } = transportFor(cluster);
  return runVirtDiscovery({ get, now: () => new Date('2026-11-26T10:00:00Z'), ...options });
};

/* ------------------------------------------------------ GET-only discovery */

test('ordinary discovery sends GET requests only, never a POST', async () => {
  const cluster = fakeCluster();
  const result = await discover(cluster, { namespaces: ['dev'], sourceNamespace: 'openshift-virtualization-os-images' });
  assert.ok(cluster.calls.length > 10, 'many reads happened');
  assert.deepEqual([...new Set(cluster.calls.map((c) => c.method))], ['GET']);
  assert.equal(cluster.calls.filter((c) => c.path.includes('selfsubjectaccessreviews')).length, 0);
  assert.equal(result.status, 'complete');
});

test('discovery is handed only get(): it cannot reach the access-review method', () => {
  const api = read('src', 'ocpVirtApi.mjs');
  assert.doesNotMatch(api, /selfSubjectAccessReview\(|selfsubjectaccessreviews/i);
  assert.doesNotMatch(api, /method:\s*['"](POST|PUT|PATCH|DELETE)/i);
  const server = read('server.js');
  const start = server.indexOf("app.post('/api/openshift/virt-discovery'");
  const end = server.indexOf('/**\n * Verify create permissions', start);
  const handler = server.slice(start, end);
  assert.match(handler, /const \{ get \} = createOpenshiftTransport\(/, 'destructures only get');
  assert.doesNotMatch(handler, /selfSubjectAccessReview/);
});

test('every request carries the bearer token only in the Authorization header, never in the path', async () => {
  const cluster = fakeCluster();
  await discover(cluster, { namespaces: ['dev'] });
  assert.ok(cluster.calls.every((c) => c.headers.Authorization === `Bearer ${TOKEN}`));
  assert.ok(cluster.calls.every((c) => !c.path.includes(TOKEN)));
});

test('TLS follows the effective setting: skip means no verification, verify means verification', async () => {
  const skip = fakeCluster();
  await transportFor(skip, { skipTls: true }).get('/version');
  assert.equal(skip.calls[0].rejectUnauthorized, false);
  const verify = fakeCluster();
  await transportFor(verify, { skipTls: false }).get('/version');
  assert.equal(verify.calls[0].rejectUnauthorized, true);
});

test('the transport refuses absolute URLs, protocol-relative paths and a missing token', async () => {
  const cluster = fakeCluster();
  const transport = transportFor(cluster);
  for (const bad of ['https://evil.example/x', '//evil.example/x', 'api/v1/namespaces', '']) {
    const result = await transport.get(bad);
    assert.equal(result.ok, false);
    assert.equal(result.kind, ERROR_KIND.BAD_REQUEST);
  }
  const noToken = await createOpenshiftTransport({ apiHost: API, token: '', request: cluster.request }).get('/version');
  assert.equal(noToken.kind, ERROR_KIND.BAD_REQUEST);
  assert.equal(cluster.calls.length, 0, 'nothing was sent');
});

/* -------------------------------------------------- Explicit SSAR verification */

test('permission verification POSTs only SelfSubjectAccessReview, to the one approved path', async () => {
  const cluster = fakeCluster();
  const transport = transportFor(cluster);
  const result = await runPermissionVerification({
    get: transport.get,
    selfSubjectAccessReview: transport.selfSubjectAccessReview,
    namespaces: ['dev']
  });
  const posts = cluster.calls.filter((c) => c.method === 'POST');
  assert.ok(posts.length >= 8, 'one review per check');
  assert.equal(posts.length, result.requestCount);
  for (const post of posts) {
    assert.equal(post.path, SSAR_PATH);
    assert.equal(post.body.kind, 'SelfSubjectAccessReview');
    assert.equal(post.body.apiVersion, 'authorization.k8s.io/v1');
    assert.ok(isApprovedSsarBody(post.body));
    assert.deepEqual(Object.keys(post.body).sort(), ['apiVersion', 'kind', 'spec']);
  }
  assert.deepEqual(
    [...new Set(cluster.calls.filter((c) => c.method !== 'POST').map((c) => c.method))],
    ['GET']
  );
  assert.equal(result.persistent, false);
  assert.equal(result.method, 'SelfSubjectAccessReview');
});

test('the transport refuses any POST that is not an approved access review', async () => {
  const cluster = fakeCluster();
  const { selfSubjectAccessReview } = transportFor(cluster);
  const attempts = [
    { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'evil' } },
    { apiVersion: 'kubevirt.io/v1', kind: 'VirtualMachine', metadata: { name: 'x' } },
    buildSsarBody({ verb: 'delete', resource: 'namespaces' }),
    buildSsarBody({ verb: 'create', resource: 'pods/exec' }),
    { ...buildSsarBody({ verb: 'create', resource: 'namespaces' }), metadata: { name: 'extra' } },
    { ...buildSsarBody({ verb: 'create', resource: 'namespaces' }), spec: { resourceAttributes: { verb: 'create', resource: 'namespaces' }, extra: 1 } },
    null,
    'string'
  ];
  for (const body of attempts) {
    const result = await selfSubjectAccessReview(body);
    assert.equal(result.ok, false);
    assert.equal(result.kind, ERROR_KIND.BAD_REQUEST);
  }
  assert.equal(cluster.calls.length, 0, 'nothing reached the cluster');
});

test('the access-review method can only POST to the approved path', async () => {
  const cluster = fakeCluster();
  await transportFor(cluster).selfSubjectAccessReview(buildSsarBody({ verb: 'create', resource: 'namespaces' }));
  assert.equal(cluster.calls.length, 1);
  assert.equal(cluster.calls[0].method, 'POST');
  assert.equal(cluster.calls[0].path, SSAR_PATH);
});

test('the permission route is the only server route that uses the access-review method', () => {
  const server = read('server.js');
  const uses = [...server.matchAll(/selfSubjectAccessReview/g)].length;
  const start = server.indexOf("app.post('/api/openshift/virt-permissions'");
  const end = server.indexOf('/**\n * Is the target cluster', start);
  assert.ok(start > 0 && end > start);
  const handler = server.slice(start, end);
  assert.equal(uses, [...handler.matchAll(/selfSubjectAccessReview/g)].length, 'only inside that handler');
  assert.match(handler, /Choose a namespace before verifying permissions/);
  assert.doesNotMatch(handler, /event\([^)]*token/i);
  assert.doesNotMatch(handler, /res\.json\([^)]*token/i);
});

test('permission verification checks only the namespaces it is given', async () => {
  const cluster = fakeCluster({ lists: { ...LISTS(), namespaces: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => meta(n)) } });
  const transport = transportFor(cluster);
  const result = await runPermissionVerification({
    get: transport.get, selfSubjectAccessReview: transport.selfSubjectAccessReview, namespaces: ['dev']
  });
  assert.deepEqual(result.namespaces.map((n) => n.namespace), ['dev']);
  const reviewed = cluster.calls.filter((c) => c.method === 'POST')
    .map((c) => c.body.spec.resourceAttributes.namespace).filter(Boolean);
  assert.ok(reviewed.length > 0);
  assert.ok(reviewed.every((ns) => ['dev', 'openshift-virtualization-os-images'].includes(ns)), 'selected + boot image namespace only');
  assert.ok(!cluster.calls.some((c) => c.path === '/api/v1/namespaces'), 'it never listed namespaces to fan out');
});

test('extra namespaces are checked only when explicitly passed, and capped', async () => {
  const cluster = fakeCluster();
  const transport = transportFor(cluster);
  const extra = await runPermissionVerification({
    get: transport.get, selfSubjectAccessReview: transport.selfSubjectAccessReview, namespaces: ['dev', 'team-a']
  });
  assert.deepEqual(extra.namespaces.map((n) => n.namespace), ['dev', 'team-a']);
  const capped = cleanNamespaceList('a,b,c,d,e,f,g,h', 5);
  assert.equal(capped.length, 5);
  assert.deepEqual(cleanNamespaceList('Bad_Name,ok,ok, -x,y'), ['ok', 'y'], 'invalid and duplicate names are dropped');
});

test('the permission list covers what the provisioning role does, not only VM create', () => {
  const ids = requiredVmPermissions({ namespace: 'dev', networkMode: 'bridge' }).map((c) => c.id);
  for (const needed of ['namespace-get', 'namespace-create', 'vm-get', 'vm-create', 'boot-image-clone',
    'network-attachment-get', 'network-attachment-create']) {
    assert.ok(ids.includes(needed), needed);
  }
  const clone = requiredVmPermissions({ namespace: 'dev', sourceNamespace: 'images' }).find((c) => c.id === 'boot-image-clone');
  assert.equal(clone.resource, 'datavolumes');
  assert.equal(clone.subresource, 'source');
  assert.equal(clone.namespace, 'images', 'checked in the boot image namespace, not the VM namespace');
  const masquerade = requiredVmPermissions({ namespace: 'dev', networkMode: 'masquerade' }).map((c) => c.id);
  assert.ok(!masquerade.includes('network-attachment-get'));
});

test('Allowed, Denied and Unable to verify: a denied or unknown permission is never shown as allowed', async () => {
  assert.equal(interpretAccessReview({ ok: true, body: { status: { allowed: true } } }).state, P.ALLOWED);
  assert.equal(interpretAccessReview({ ok: true, body: { status: { allowed: false } } }).state, P.DENIED);
  assert.equal(interpretAccessReview({ ok: true, body: { status: { allowed: true, denied: true } } }).state, P.DENIED);
  const evaluationError = interpretAccessReview({ ok: true, body: { status: { allowed: false, evaluationError: 'x' } } });
  assert.equal(evaluationError.state, P.UNABLE);
  for (const response of [
    { ok: true, body: {} },
    { ok: true, body: { status: {} } },
    { ok: false, kind: ERROR_KIND.FORBIDDEN },
    { ok: false, kind: ERROR_KIND.UNAUTHORIZED },
    { ok: false, kind: ERROR_KIND.TIMEOUT },
    undefined
  ]) {
    assert.notEqual(interpretAccessReview(response).state, P.ALLOWED, JSON.stringify(response));
  }

  const denyClone = fakeCluster({
    ssar: (body) => json({ status: { allowed: body.spec.resourceAttributes.subresource !== 'source' } })
  });
  const t = transportFor(denyClone);
  const result = await runPermissionVerification({
    get: t.get, selfSubjectAccessReview: t.selfSubjectAccessReview, namespaces: ['dev']
  });
  const dev = result.namespaces[0];
  assert.equal(dev.overall, P.DENIED);
  assert.equal(dev.checks.find((c) => c.id === 'boot-image-clone').state, P.DENIED);

  const failing = fakeCluster({ override: (req) => (req.method === 'POST' ? { timeout: true } : undefined) });
  const ft = transportFor(failing);
  const unable = await runPermissionVerification({
    get: ft.get, selfSubjectAccessReview: ft.selfSubjectAccessReview, namespaces: ['dev']
  });
  assert.equal(unable.namespaces[0].overall, P.UNABLE);
  assert.notEqual(unable.namespaces[0].overall, P.ALLOWED);
});

test('an unneeded optional denial does not block, a required unknown does', () => {
  const base = (state, requirement) => ({ requirement, state });
  assert.equal(summarizePermissions([base(P.ALLOWED, 'required'), base(P.DENIED, 'optional')]), P.ALLOWED);
  assert.equal(summarizePermissions([base(P.ALLOWED, 'required'), base(P.UNABLE, 'required')]), P.UNABLE);
  assert.equal(summarizePermissions([base(P.DENIED, 'required'), base(P.ALLOWED, 'required')]), P.DENIED);
  assert.equal(summarizePermissions([base(P.ALLOWED, 'required'), base(P.DENIED, 'if_namespace_missing')]), P.UNABLE);
});

test('the permission result names the identity and the connection context, never the token', async () => {
  const cluster = fakeCluster();
  const t = transportFor(cluster);
  const result = await runPermissionVerification({
    get: t.get, selfSubjectAccessReview: t.selfSubjectAccessReview, namespaces: ['dev']
  });
  assert.equal(result.identity.username, 'alice');
  assert.doesNotMatch(JSON.stringify(result), new RegExp(TOKEN.replace(/[~]/g, '.')));
  const shared = permissionView(result, { source: 'shared' });
  const own = permissionView(result, { source: 'local' });
  assert.match(shared.identity, /alice.*shared OpenShift connection from Step 3/);
  assert.match(own.identity, /alice.*own OpenShift connection/);
  const noIdentity = permissionView({ ...result, identity: { state: 'unknown', username: null } }, { source: 'local' });
  assert.match(noIdentity.identity, /identity name could not be read/);
});

test('POST verification creates nothing: no write verb or resource body is ever sent', async () => {
  const cluster = fakeCluster();
  const t = transportFor(cluster);
  await runPermissionVerification({ get: t.get, selfSubjectAccessReview: t.selfSubjectAccessReview, namespaces: ['dev'] });
  const methods = new Set(cluster.calls.map((c) => c.method));
  assert.deepEqual([...methods].sort(), ['GET', 'POST']);
  for (const post of cluster.calls.filter((c) => c.method === 'POST')) {
    assert.ok(!('metadata' in post.body), 'no object is described, only an attribute set');
    assert.ok(['get', 'list', 'create'].includes(post.body.spec.resourceAttributes.verb));
  }
});

/* ---------------------------------------------- Authentication and RBAC failures */

test('401 on the first read: authentication failed, nothing discovered, no choices', async () => {
  const cluster = fakeCluster({ override: () => json({}, 401) });
  const result = await discover(cluster);
  assert.equal(result.status, 'authentication_failed');
  assert.equal(result.connection.kind, ERROR_KIND.UNAUTHORIZED);
  assert.deepEqual(result.namespaces, []);
  assert.equal(discoveryUsable(result), false);
  assert.equal(result.detected.namespaces, false, 'not "detected and empty"');
  assert.match(discoverySummary(result).headline, /Authentication failed/);
  assert.equal(cluster.calls.length, 1, 'stopped at the first rejected read');
});

test('403 on some lists: partial, each says access denied and none is shown as empty', async () => {
  const cluster = fakeCluster({
    override: (req) => (/\/storageclasses|\/virtualmachineclusterinstancetypes/.test(req.path) ? json({}, 403) : undefined)
  });
  const result = await discover(cluster, { namespaces: ['dev'] });
  assert.equal(result.status, 'partial');
  assert.equal(result.resources.storageClasses.state, 'access_denied');
  assert.equal(result.resources.instanceTypes.state, 'access_denied');
  assert.match(result.resources.storageClasses.message, /Access denied/);
  assert.match(result.resources.storageClasses.message, /not the same as none existing/);
  assert.equal(result.detected.storageClasses, false);
  assert.equal(result.detected.instanceTypes, false);
  assert.ok(result.detected.namespaces, 'the readable lists are still offered');
  const summary = discoverySummary(result);
  assert.match(summary.headline, /Partial discovery/);
  assert.ok(summary.unreadable.includes('storageClasses'));
  assert.equal(discoveryUsable(result), true);
});

test('403 on readiness is access denied: never ready and never not installed', async () => {
  const cluster = fakeCluster({ override: (req) => (/hyperconvergeds|clusterserviceversions/.test(req.path) ? json({}, 403) : undefined) });
  const readiness = await runVirtualizationCheck({ get: transportFor(cluster).get });
  assert.equal(readiness.status, 'access_denied');
  assert.notEqual(readiness.status, 'ready');
  assert.notEqual(readiness.status, 'not_installed');
  assert.equal(readinessView(readiness).label, 'Access denied');
});

test('unreachable API and timeout are "API unavailable", not "none found"', async () => {
  for (const reply of [{ timeout: true }, { networkError: 'ECONNREFUSED' }, { networkError: 'DEPTH_ZERO_SELF_SIGNED_CERT' }]) {
    const result = await discover(fakeCluster({ override: () => reply }));
    assert.equal(result.status, 'api_unavailable');
    assert.equal(discoveryUsable(result), false);
    assert.deepEqual(result.namespaces, []);
    assert.match(discoverySummary(result).headline, /Nothing was discovered/);
  }
  const tls = await discover(fakeCluster({ override: () => ({ networkError: 'DEPTH_ZERO_SELF_SIGNED_CERT' }) }));
  assert.equal(tls.connection.kind, ERROR_KIND.TLS);
});

test('error text carries no token, URL, host or response body', async () => {
  const secretBody = 'internal-detail-do-not-show https://user:pass@internal.example/x';
  const cases = [
    () => ({ status: 401, raw: secretBody }),
    () => ({ status: 403, raw: secretBody }),
    () => ({ status: 500, raw: secretBody }),
    () => ({ status: 200, raw: `<html>${secretBody}</html>` }),
    () => ({ networkError: 'ECONNRESET' }),
    () => ({ timeout: true })
  ];
  for (const make of cases) {
    const cluster = fakeCluster({ override: () => make() });
    const t = transportFor(cluster);
    const probe = await t.get('/version');
    const result = await discover(fakeCluster({ override: () => make() }), { namespaces: ['dev'] });
    const everything = JSON.stringify([probe, result]);
    assert.doesNotMatch(everything, /internal-detail|user:pass|internal\.example|SECRET-TOKEN|api\.cluster\.example|Bearer/);
  }
});

test('a safe API host has no credentials, path or query', () => {
  assert.equal(safeApiHost('https://user:pw@api.example:6443/some/path?token=abc'), 'https://api.example:6443');
  assert.equal(safeApiHost('api.example:6443'), 'https://api.example:6443');
  assert.equal(safeApiHost('not a url'), '');
  assert.equal(safeApiHost(''), '');
});

/* ------------------------------------- API discovery and version compatibility */

test('resource versions come from API discovery, not constants', async () => {
  // This cluster only serves instancetype v1beta1 and prefers it. A hardcoded v1 would 404.
  const served = SERVED();
  delete served['instancetype.kubevirt.io/v1'];
  const cluster = fakeCluster({
    groups: ALL_GROUPS().map((g) => (g.name === 'instancetype.kubevirt.io' ? group(g.name, 'v1beta1', ['v1beta1']) : g)),
    served
  });
  const result = await discover(cluster, { namespaces: ['dev'] });
  assert.equal(result.resources.instanceTypes.state, 'ok');
  assert.equal(result.resources.instanceTypes.version, 'v1beta1');
  const hit = cluster.calls.filter((c) => c.path.includes('instancetype.kubevirt.io'));
  assert.ok(hit.some((c) => c.path.includes('/v1beta1/virtualmachineclusterinstancetypes')));
  assert.ok(!hit.some((c) => /\/v1\/virtualmachine/.test(c.path)), 'never asked for a version discovery did not offer');
  assert.deepEqual(result.instanceTypes.map((t) => t.id).sort(), ['u1.large', 'u1.medium']);
});

test('the preferred version wins when several are served; a 404 version is skipped', async () => {
  const served = SERVED();
  delete served['instancetype.kubevirt.io/v1'];
  const cluster = fakeCluster({
    groups: ALL_GROUPS().map((g) => (g.name === 'instancetype.kubevirt.io' ? group(g.name, 'v1', ['v1', 'v1beta1']) : g)),
    served
  });
  const result = await discover(cluster);
  assert.equal(result.resources.instanceTypes.version, 'v1beta1', 'fell back to the served version');
  const both = await discover(fakeCluster());
  assert.equal(both.resources.instanceTypes.version, 'v1', 'preferred when served');
});

test('API discovery is read once and shared, not repeated per resource', async () => {
  const cluster = fakeCluster();
  await discover(cluster, { namespaces: ['dev'] });
  assert.equal(cluster.calls.filter((c) => c.path === '/apis').length, 1);
  const gv = cluster.calls.filter((c) => /^\/apis\/[^/]+\/[^/]+$/.test(c.path)).map((c) => c.path);
  assert.equal(new Set(gv).size, gv.length, 'each group/version read once');
});

/* --------------------------------------- Missing CRDs versus empty lists */

test('a missing API is "not installed", an existing API with no objects is "none found"', async () => {
  const cluster = fakeCluster({
    groups: ALL_GROUPS().filter((g) => g.name !== 'k8s.cni.cncf.io'),
    lists: { ...LISTS(), datavolumes: [] }
  });
  const result = await discover(cluster, { namespaces: ['dev'] });
  assert.equal(result.resources.networkAttachments.state, 'api_missing');
  assert.match(result.resources.networkAttachments.message, /API is not installed/);
  assert.equal(result.resources.dataVolumes.state, 'empty');
  assert.match(result.resources.dataVolumes.message, /No DataVolumes found/);
  assert.notEqual(result.resources.networkAttachments.state, result.resources.dataVolumes.state);
  assert.ok(!cluster.calls.some((c) => c.path.includes('network-attachment-definitions?')), 'no list call for an API discovery omitted');
});

test('a 404 on a list whose API discovery says exists is unavailable, never an empty list', async () => {
  const cluster = fakeCluster({
    override: (req) => (req.path.includes('/network-attachment-definitions?') ? json({}, 404) : undefined)
  });
  const result = await discover(cluster);
  assert.equal(result.resources.networkAttachments.state, 'unavailable');
  assert.notEqual(result.resources.networkAttachments.state, 'empty');
  assert.notEqual(result.resources.networkAttachments.state, 'api_missing');
  assert.equal(result.detected.networkAttachments, false);
  assert.equal(result.status, 'partial');
});

test('missing CRD is shown as a notice, and an empty list as "none found"', async () => {
  const cluster = fakeCluster({
    groups: ALL_GROUPS().filter((g) => g.name !== 'k8s.cni.cncf.io'),
    lists: { ...LISTS(), storageclasses: [] }
  });
  const result = await discover(cluster);
  const summary = discoverySummary(result);
  const row = (key) => summary.rows.find((r) => r.key === key);
  assert.equal(row('networkAttachments').stateLabel, 'API not installed');
  assert.equal(row('storageClasses').stateLabel, 'None found');
  assert.ok(summary.notices.some((n) => /network attachments API is not installed/.test(n)));
});

test('readiness reports an API the VM role needs but the cluster does not serve', async () => {
  const cluster = fakeCluster({ groups: ALL_GROUPS().filter((g) => g.name !== 'instancetype.kubevirt.io') });
  const result = await discover(cluster);
  const view = readinessView(result.readiness);
  assert.ok(view.missingApis.some((api) => /Instancetype/i.test(api)), JSON.stringify(view.missingApis));
});

/* ------------------------------------------------------ Selected namespace */

test('quota, limit range and VM reads happen only for the selected namespaces', async () => {
  const cluster = fakeCluster();
  const result = await discover(cluster, { namespaces: ['dev'], vmName: 'existing-vm' });
  const perNs = cluster.calls.filter((c) => /\/(resourcequotas|limitranges|virtualmachines)(\?|$)/.test(c.path));
  assert.ok(perNs.length >= 3);
  assert.ok(perNs.every((c) => c.path.includes('/namespaces/dev/')), 'only dev');
  assert.deepEqual(Object.keys(result.perNamespace), ['dev']);
  assert.deepEqual(result.scope.namespaces, ['dev']);

  const none = fakeCluster();
  const bare = await discover(none, {});
  assert.deepEqual(Object.keys(bare.perNamespace), []);
  assert.ok(!none.calls.some((c) => /\/resourcequotas|\/limitranges/.test(c.path)), 'no namespace selected means no per-namespace reads');
});

test('quota reporting: VM count limit, limit ranges, existing VMs and a name conflict', async () => {
  const result = await discover(fakeCluster(), { namespaces: ['dev'], vmName: 'existing-vm' });
  const dev = result.perNamespace.dev;
  assert.deepEqual(dev.vmCountLimit, { hard: '5', used: '2', quota: 'q' });
  assert.equal(dev.nameConflict, true);
  const details = namespaceDetails(result, 'dev');
  assert.equal(details.nameConflict, 'conflict');
  assert.ok(details.lines.some((l) => /VM count limit: 2 of 5 used/.test(l)));
  assert.ok(details.lines.some((l) => /Limit range: lr/.test(l)));
  assert.ok(details.lines.some((l) => /1 virtual machine in this namespace/.test(l)));

  const fresh = await discover(fakeCluster(), { namespaces: ['dev'], vmName: 'brand-new' });
  assert.equal(fresh.perNamespace.dev.nameConflict, false);
  assert.equal(namespaceDetails(fresh, 'dev').nameConflict, 'none');
});

test('an unreadable VM list means "unknown", never "no conflict"', async () => {
  const cluster = fakeCluster({ override: (req) => (/\/virtualmachines\?/.test(req.path) ? json({}, 403) : undefined) });
  const result = await discover(cluster, { namespaces: ['dev'], vmName: 'whatever' });
  assert.equal(result.perNamespace.dev.nameConflict, null);
  assert.equal(namespaceDetails(result, 'dev').nameConflict, 'unknown');
  assert.equal(result.status, 'partial');
});

test('a result covers only the namespaces it read', async () => {
  const result = await discover(fakeCluster(), { namespaces: ['dev'], sourceNamespace: 'openshift-virtualization-os-images' });
  assert.deepEqual(scopeStatus(result, { namespace: 'dev', sourceNamespace: 'openshift-virtualization-os-images' }),
    { namespaceCovered: true, sourceCovered: true });
  assert.equal(scopeStatus(result, { namespace: 'prod' }).namespaceCovered, false);
  assert.equal(scopeStatus(result, { sourceNamespace: 'other-images' }).sourceCovered, false);
  assert.equal(namespaceDetails(result, 'prod'), null, 'no quota data is invented for another namespace');
});

/* ------------------------------------------- DataSources, storage and NADs */

test('DataSource readiness is ready, not ready or unknown, and only Ready=True is ready', async () => {
  const result = await discover(fakeCluster());
  const byId = Object.fromEntries(result.guestOsImages.map((i) => [i.id, i]));
  assert.equal(byId.rhel9.readiness, 'ready');
  assert.equal(byId.rhel9.ready, true);
  assert.equal(byId.rhel8.readiness, 'not_ready');
  assert.equal(byId['centos-stream9'].readiness, 'unknown', 'no Ready condition is not evidence it can boot');
  assert.equal(byId['centos-stream9'].ready, false);
  assert.equal(imageReadinessSuffix(byId.rhel9), '');
  assert.equal(imageReadinessSuffix(byId.rhel8), ' (image not ready)');
  assert.equal(imageReadinessSuffix(byId['centos-stream9']), ' (not verified)');
});

test('boot choices are DataSources; PVCs, DataVolumes and templates are information only', async () => {
  const result = await discover(fakeCluster(), { namespaces: ['dev'] });
  assert.deepEqual(result.guestOsImages.map((i) => i.id).sort(), ['centos-stream9', 'rhel8', 'rhel9']);
  assert.ok(!result.guestOsImages.some((i) => /golden/.test(i.id)), 'a PVC or DataVolume is not offered as a boot image');
  assert.match(result.otherBootSources.note, /boots from a DataSource only/);
  assert.equal(result.otherBootSources.pvcs.items[0].name, 'golden-pvc');
  assert.equal(result.otherBootSources.dataVolumes.items[0].name, 'golden-dv');
  assert.equal(result.otherBootSources.templates.items[0].name, 'rhel9-server-small');
  assert.equal(result.instanceTypeDetails.namespaced[0].id, 'team-small');
  assert.ok(!result.instanceTypes.some((t) => t.id === 'team-small'), 'namespaced instance types are not offered');
});

test('StorageClass discovery reports the default and CDI storage profiles', async () => {
  const result = await discover(fakeCluster());
  assert.deepEqual(result.storageClasses.map((s) => [s.name, s.default]), [['fast', true], ['slow', false]]);
  assert.equal(result.storage.classes.find((c) => c.name === 'fast').provisioner, 'csi.example');
  assert.equal(result.storage.profiles[0].name, 'fast');
  assert.ok(result.detected.storageClasses);
});

test('network attachment discovery returns namespace/name and treats none as a real answer', async () => {
  const result = await discover(fakeCluster());
  assert.deepEqual(result.networkAttachments.map((n) => n.id), ['dev/br-ex']);
  const none = await discover(fakeCluster({ lists: { ...LISTS(), 'network-attachment-definitions': [] } }));
  assert.equal(none.resources.networkAttachments.state, 'empty');
  assert.ok(none.detected.networkAttachments, 'readable and empty is an answer');
  assert.deepEqual(none.networkAttachments, []);
});

test('system namespaces are not offered as choices', async () => {
  const result = await discover(fakeCluster());
  assert.deepEqual(result.namespaces, ['dev', 'prod']);
});

test('readiness: a healthy install is ready, and discovery carries the same answer', async () => {
  const result = await discover(fakeCluster());
  assert.equal(result.readiness.status, 'ready');
  assert.equal(readinessView(result.readiness).tone, 'success');
  assert.equal(result.cluster.version, 'v1.31.4');
  assert.equal(result.discoveredAt, '2026-11-26T10:00:00.000Z');
});

/* ------------------------------------------------------------- Freshness */

test('the fingerprint changes when any effective connection property changes', () => {
  const salt = newSessionSalt();
  const base = { apiHost: API, token: TOKEN, skipTlsVerify: true };
  const fp = (c) => connectionFingerprint(c, salt);
  assert.equal(fp(base), fp({ ...base }), 'stable for the same connection');
  assert.equal(fp(base), fp({ ...base, apiHost: 'HTTPS://api.cluster.example:6443/' }), 'host spelling does not matter');
  const changed = [
    { ...base, apiHost: 'https://api.other.example:6443' },
    { ...base, token: `${TOKEN}-rotated` },
    { ...base, skipTlsVerify: false },
    { ...base, caBundle: '-----BEGIN CERTIFICATE-----x' }
  ];
  changed.forEach((c) => assert.notEqual(fp(c), fp(base), JSON.stringify(Object.keys(c))));
});

test('the fingerprint is salted per session and reveals neither the token nor the host', () => {
  const connection = { apiHost: API, token: TOKEN, skipTlsVerify: true };
  const a = connectionFingerprint(connection, newSessionSalt());
  const b = connectionFingerprint(connection, newSessionSalt());
  assert.notEqual(a, b, 'a new page load makes a new fingerprint');
  assert.doesNotMatch(a, /SECRET|sha256|cluster|example/i);
  assert.ok(!a.includes(TOKEN));
});

test('results show as current only for the exact connection that produced them', () => {
  const salt = newSessionSalt();
  const base = { apiHost: API, token: TOKEN, skipTlsVerify: true };
  const result = { busy: false, fingerprint: connectionFingerprint(base, salt) };
  assert.equal(resultIsCurrent(result, connectionFingerprint(base, salt)), true);
  assert.equal(resultIsCurrent(result, connectionFingerprint({ ...base, token: 'other' }, salt)), false);
  assert.equal(resultIsCurrent(result, connectionFingerprint({ ...base, apiHost: 'https://x:6443' }, salt)), false);
  assert.equal(resultIsCurrent(result, connectionFingerprint({ ...base, skipTlsVerify: false }, salt)), false);
  assert.equal(resultIsCurrent({ ...result, busy: true }, result.fingerprint), false, 'a run in progress is not current');
  assert.equal(resultIsCurrent(null, result.fingerprint), false);
  assert.equal(resultIsCurrent(result, ''), false);
});

test('a permission answer matches only the namespaces and network mode it checked', async () => {
  const cluster = fakeCluster();
  const t = transportFor(cluster);
  const result = await runPermissionVerification({
    get: t.get, selfSubjectAccessReview: t.selfSubjectAccessReview, namespaces: ['dev'], networkMode: 'bridge'
  });
  assert.equal(permissionResultMatches(result, { namespaces: ['dev'], networkMode: 'bridge' }), true);
  assert.equal(permissionResultMatches(result, { namespaces: ['dev', 'prod'], networkMode: 'bridge' }), false, 'a namespace was added');
  assert.equal(permissionResultMatches(result, { namespaces: ['prod'], networkMode: 'bridge' }), false);
  assert.equal(permissionResultMatches(result, { namespaces: ['dev'], networkMode: 'masquerade' }), false);
  assert.equal(permissionResultMatches(null, { namespaces: ['dev'] }), false);
});

test('freshness data lives in memory only: it is not in the preflight JSON, exports, storage or requests', () => {
  const app = read('src', 'App.jsx');
  assert.match(app, /const \[virtSessionSalt\] = useState\(\(\) => newSessionSalt\(\)\)/);
  assert.doesNotMatch(app, /localStorage[^\n]*(fingerprint|virtSessionSalt)/i);
  assert.doesNotMatch(app, /sessionStorage[^\n]*(fingerprint|virtSessionSalt)/i);
  assert.doesNotMatch(app, /set\([^)]*(fingerprint|virtSessionSalt)/);
  // The fingerprint is never part of a request body or a logged line.
  const posts = [...app.matchAll(/JSON\.stringify\(\{[^}]*\}\)/g)].map((m) => m[0]);
  assert.ok(!posts.some((body) => /fingerprint|virtSessionSalt/.test(body)));
  const freshness = stripComments(read('src', 'ocpVirtFreshness.mjs'));
  assert.doesNotMatch(freshness, /localStorage|sessionStorage|fetch\(|console\./);
  const server = read('server.js');
  assert.doesNotMatch(server, /fingerprint[^\n]*virt|virt[^\n]*fingerprint/i);
});

test('the form shows a result only when its fingerprint matches, and hides it with a message otherwise', () => {
  const app = read('src', 'App.jsx');
  assert.match(app, /discoveryRun = virtDiscovery && virtDiscovery\.fingerprint === fingerprint/);
  assert.match(app, /const discoveryStale = Boolean\(virtDiscovery && !discoveryRun\)/);
  assert.match(app, /const permissionRun = virtPermissions && virtPermissions\.fingerprint === fingerprint/);
  assert.match(app, /permissionResultMatches\(permissionRun, \{ namespaces: permissionNamespaces, sourceNamespace, networkMode \}\)/);
  assert.match(app, /resultIsCurrent\(ocpVirtCheck, fingerprint\)/);
  const section = read('src', 'OpenshiftVirtDiscoverySection.jsx');
  assert.match(section, /The connection changed since the last discovery/);
  assert.match(section, /The earlier results are hidden/);
  assert.match(section, /earlier\s+answer is hidden/);
});

/* ----------------------------------------------- Provenance and no overwrite */

test('provenance: discovered, manual, not verified and unavailable are told apart', () => {
  const options = ['dev', 'prod'];
  assert.equal(fieldProvenance({ value: 'dev', options, resourceState: 'ok', discoveryRan: true }), PROVENANCE.DISCOVERED);
  assert.equal(fieldProvenance({ value: 'mine', options, resourceState: 'ok', discoveryRan: true }), PROVENANCE.MANUAL);
  assert.equal(fieldProvenance({ value: 'dev', options: [], discoveryRan: false }), PROVENANCE.NOT_VERIFIED);
  assert.equal(fieldProvenance({ value: 'dev', options: [], resourceState: 'access_denied', discoveryRan: true }), PROVENANCE.UNAVAILABLE);
  assert.equal(fieldProvenance({ value: 'dev', options: [], resourceState: 'api_missing', discoveryRan: true }), PROVENANCE.UNAVAILABLE);
  assert.equal(fieldProvenance({ value: 'x', options: [], resourceState: 'empty', discoveryRan: true }), PROVENANCE.MANUAL, 'readable and empty: a typed value is manual');
  assert.equal(fieldProvenance({ value: '  ', options, resourceState: 'ok', discoveryRan: true }), null, 'an empty field has nothing to label');
});

test('discovery never overwrites a form value: its handlers write only to discovery state', () => {
  const app = read('src', 'App.jsx');
  const start = app.indexOf('const runOcpVirtualizationCheck = async');
  const end = app.indexOf('// Text field with detected values offered as suggestions');
  assert.ok(start > 0 && end > start);
  const handlers = app.slice(start, end);
  for (const name of ['runOcpVirtualizationCheck', 'runVirtDiscovery', 'runVirtPermissionCheck']) {
    assert.match(handlers, new RegExp(`const ${name} = async`));
  }
  assert.doesNotMatch(handlers, /\bset\(['"`]/, 'no form write');
  assert.doesNotMatch(handlers, /setData\(|updateData\(|setForm/);
  assert.match(handlers, /setVirtDiscovery\(/);
  assert.match(handlers, /setVirtPermissions\(/);
});

test('discovery data and view helpers are values in, labels out: none takes a setter', () => {
  const view = stripComments(read('src', 'ocpVirtDiscoveryView.mjs'));
  assert.doesNotMatch(view, /\bset\(|setData|fetch\(|localStorage/);
  const section = read('src', 'OpenshiftVirtDiscoverySection.jsx');
  assert.doesNotMatch(section, /\bset\(['"`]|fetch\(/);
  assert.match(section, /Pure display/);
});

test('suggestion fields still accept typed values and only decorate them', () => {
  const app = read('src', 'App.jsx');
  const start = app.indexOf('const renderSuggestField');
  const field = app.slice(start, app.indexOf('// Self Service template: the same playbook', start));
  assert.match(field, /onChange=\{\(_, v\) => set\(path, v\)\}/, 'the user edit is the only write');
  assert.match(field, /<ProvenanceLabel kind=\{provenance\} \/>/);
  assert.match(field, /list=\{options\.length \? listId : undefined\}/, 'options are a datalist, not a replacement');
});

test('the guest OS dropdowns write only on the user choice, and not from discovery results', () => {
  const app = read('src', 'App.jsx');
  const start = app.indexOf('const chooseGuestImage');
  const block = app.slice(start, start + 400);
  assert.match(block, /set\('component_config\.openshift_virt\.source_name', image\.id\)/);
  // Nothing in the render path calls chooseGuestImage except the two onChange handlers.
  const calls = [...app.matchAll(/chooseGuestImage\(/g)].length;
  assert.equal(calls, 2, 'the two user onChange handlers, nothing else');
});

test('Self Service images use the same tri-state readiness labels', () => {
  const app = read('src', 'App.jsx');
  assert.match(app, /\$\{image\.label\}\$\{imageReadinessSuffix\(image\)\}/);
  assert.doesNotMatch(app, /image\.ready \? '' : ' \(image not ready\)'/);
});

/* ------------------------------------------------ Step 1 and the three sections */

test('Step 1 stays authoritative: AAP mode shows the Self Service policy, Local does not', () => {
  assert.equal(virtStep4Mode({ aap: { enabled: true } }).showSelfServicePolicy, true);
  assert.equal(virtStep4Mode({ aap: { enabled: false } }).showSelfServicePolicy, false);
  assert.equal(virtStep4Mode({}).usesAap, true, 'AAP is the default, as in Step 1');
  assert.equal(virtStep4Mode({ aap: { enabled: false } }).showAdvancedTemplateName, false);
  const app = read('src', 'App.jsx');
  const start = app.indexOf('const renderOpenshiftVirtConfig');
  const form = app.slice(start, app.indexOf('\n  };\n', start));
  assert.match(form, /step4Mode\.showSelfServicePolicy\s*\?\s*renderSelfServiceSection/);
  assert.doesNotMatch(form, /Local Ansible|Using AAP|execution mode/i, 'Step 4 does not ask again');
});

test('Step 3 stays the shared connection: the form resolves it and discovery uses it', () => {
  const app = read('src', 'App.jsx');
  assert.match(app, /const connection = resolveOpenshiftVirtConnection\(data\)/);
  assert.match(app, /connectionSource=\{connection\.source\}/);
  assert.match(app, /connectionFingerprint\(connection, virtSessionSalt\)/);
  for (const route of ['virt-discovery', 'virt-permissions', 'virtualization-check']) {
    assert.match(app, new RegExp(`/api/openshift/${route}`));
  }
});

test('Section A, B and C are present, in order, with the requested names', () => {
  const app = read('src', 'App.jsx');
  const a = app.indexOf('OpenShift resource discovery</div>');
  const b = app.indexOf('VM provisioning defaults</div>');
  const c = app.indexOf('step4Mode.showSelfServicePolicy');
  assert.ok(a > 0 && b > a && c > b, `A=${a} B=${b} C=${c}`);
  const section = read('src', 'OpenshiftVirtDiscoverySection.jsx');
  assert.match(section, /Discover OpenShift resources/);
  assert.match(section, /Verify create permissions/);
  assert.match(section, /OpenShift Virtualization readiness/);
  assert.match(section, /Check more namespaces/);
  assert.doesNotMatch(section, />\s*Detect\s*</);
});

test('Advanced and Self Service job template names are unchanged, and there is no direct VM creation', () => {
  const app = read('src', 'App.jsx');
  assert.match(app, /Provision OpenShift Virt VM/);
  assert.match(app, /selfServiceJobTemplateName\(org\)/);
  const start = app.indexOf('const renderOpenshiftVirtConfig');
  const form = app.slice(start, app.indexOf('\n  };\n', start));
  assert.doesNotMatch(form, /Create VM in OpenShift|provision-virt|ProvisionVirtLaunchPanel|Launch/);
});

test('the permission button needs a namespace and the discovery button needs a connection', () => {
  const section = read('src', 'OpenshiftVirtDiscoverySection.jsx');
  assert.match(section, /isDisabled=\{!connectionReady \|\| busy\}/);
  assert.match(section, /isDisabled=\{!connectionReady \|\| !namespace \|\| permissionsBusy\}/);
  const app = read('src', 'App.jsx');
  // Neither runs unless clicked: they are only referenced from onClick-bound props.
  const calls = [...app.matchAll(/runVirtPermissionCheck\(/g)].length;
  assert.equal(calls, 1, 'only the onVerifyPermissions callback');
  assert.equal([...app.matchAll(/runVirtDiscovery\(/g)].length, 1, 'only the onDiscover callback');
  assert.doesNotMatch(app, /useEffect\([^)]*runVirt(Discovery|PermissionCheck)/);
});

/* ------------------------------------------------ Endpoint and module hygiene */

test('the existing VM endpoints are preserved', () => {
  const server = read('server.js');
  for (const route of ['/api/openshift/virt-discovery', '/api/openshift/virtualization-check',
    '/api/controller/jobs/provision-virt/preview', '/api/controller/jobs/provision-virt/launch']) {
    assert.ok(server.includes(route), route);
  }
  assert.ok(fs.existsSync(path.join(HERE, '..', 'src', 'ProvisionVirtLaunchPanel.jsx')));
  // Same request fields as before, plus the new optional ones.
  const start = server.indexOf("app.post('/api/openshift/virt-discovery'");
  const handler = server.slice(start, server.indexOf('/**\n * Verify create permissions', start));
  for (const field of ['api_host', 'token', 'skip_tls_verify', 'source_namespace']) {
    assert.ok(handler.includes(`req.body?.${field}`), field);
  }
});

test('the discovery response keeps the five lists and detected flags the form already read', async () => {
  const result = await discover(fakeCluster(), { namespaces: ['dev'] });
  for (const key of ['namespaces', 'storageClasses', 'networkAttachments', 'guestOsImages', 'instanceTypes', 'detected', 'errors', 'sourceNamespace']) {
    assert.ok(key in result, key);
  }
  for (const flag of ['namespaces', 'storageClasses', 'networkAttachments', 'guestOsImages', 'instanceTypes']) {
    assert.equal(typeof result.detected[flag], 'boolean', flag);
  }
});

test('browser-bundled modules import nothing from node, and server-only modules are not imported by the browser', () => {
  for (const file of ['ocpVirtResourceStates', 'ocpVirtFreshness', 'ocpVirtDiscovery', 'ocpVirtualizationCheck', 'ocpVirtDiscoveryView']) {
    assert.doesNotMatch(read('src', `${file}.mjs`), /from ['"]node:|require\(/, file);
  }
  const browserSources = ['App.jsx', 'OpenshiftVirtDiscoverySection.jsx', 'ocpVirtDiscoveryView.mjs', 'ocpVirtFreshness.mjs']
    .map((file) => read('src', file)).join('\n');
  for (const serverOnly of ['ocpApiTransport', 'ocpVirtApi', 'ocpVirtPermissions']) {
    assert.doesNotMatch(browserSources, new RegExp(`from ['"]\\./${serverOnly}`), serverOnly);
  }
});

test('the server requires the new modules and the module check can resolve them', () => {
  const server = read('server.js');
  for (const module of ['ocpApiTransport', 'ocpVirtApi', 'ocpVirtPermissions', 'ocpVirtResourceStates']) {
    assert.match(server, new RegExp(`require\\('\\./src/${module}\\.mjs'\\)`), module);
  }
  assert.ok(!/ocpVirtDiscoveryPaths|OCP_VIRT_CHECK_PATHS/.test(server), 'the old fixed-version path tables are gone from the server');
});
