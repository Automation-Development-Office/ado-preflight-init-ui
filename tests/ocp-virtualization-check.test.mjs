import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OCP_VIRT_CHECK_PATHS,
  OCP_VIRT_CHECK_STATUS as S,
  classifyOcpVirtualization
} from '../src/ocpVirtualizationCheck.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const csv = (phase = 'Succeeded') => ({
  items: [{
    metadata: { name: 'kubevirt-hyperconverged-operator.v4.17.1' },
    status: { phase }
  }]
});
const hco = (conditions) => ({
  items: [{ metadata: { name: 'kubevirt-hyperconverged' }, status: { conditions } }]
});
const healthy = [
  { type: 'Available', status: 'True' },
  { type: 'Progressing', status: 'False' },
  { type: 'Degraded', status: 'False' }
];

test('installed and healthy is ready', () => {
  const r = classifyOcpVirtualization({ csvList: csv(), hyperconvergedList: hco(healthy), errors: [] });
  assert.equal(r.status, S.READY);
  assert.equal(r.readOnly, true);
  assert.match(r.message, /installed and ready/i);
});

test('nothing found is "not installed" and points to the OpenShift component, not an install button', () => {
  const r = classifyOcpVirtualization({ csvList: { items: [] }, hyperconvergedList: { items: [] }, errors: [] });
  assert.equal(r.status, S.NOT_INSTALLED);
  assert.match(r.message, /not installed/i);
  assert.match(r.message, /OpenShift Virtualization.*OpenShift platform/i);
  assert.match(r.message, /does not install it/i);
});

test('installed but unhealthy is "not ready", with the reason', () => {
  const installing = classifyOcpVirtualization({
    csvList: csv('Installing'), hyperconvergedList: hco(healthy), errors: []
  });
  assert.equal(installing.status, S.NOT_READY);
  assert.match(installing.message, /Installing/);

  const noHco = classifyOcpVirtualization({ csvList: csv(), hyperconvergedList: { items: [] }, errors: [] });
  assert.equal(noHco.status, S.NOT_READY);
  assert.match(noHco.message, /no HyperConverged/i);

  const degraded = classifyOcpVirtualization({
    csvList: csv(),
    hyperconvergedList: hco([
      { type: 'Available', status: 'False', reason: 'CNVNotReady' },
      { type: 'Degraded', status: 'True', reason: 'VirtHandlerDown' }
    ]),
    errors: []
  });
  assert.equal(degraded.status, S.NOT_READY);
  assert.ok(degraded.details.problemConditions.some((c) => c.type === 'Degraded'));

  const orphanHco = classifyOcpVirtualization({
    csvList: { items: [] }, hyperconvergedList: hco(healthy), errors: []
  });
  assert.equal(orphanHco.status, S.NOT_READY);
});

// Phase 2 supersedes the Phase 1 assertion that a 403 was "unable to verify": access denied (403) now has
// its own status, and a rejected token (401) is reported as an authentication failure. Neither is ever
// "not installed" or "ready".
test('a permission or authentication error is never "not installed" and never "ready"', () => {
  const cases = [
    { errors: [{ path: OCP_VIRT_CHECK_PATHS.csv, error: 'OpenShift token was rejected. Check the token and RBAC.' }], status: S.UNABLE_TO_VERIFY, text: /permission|rejected/i },
    { errors: [{ path: OCP_VIRT_CHECK_PATHS.hyperconverged, error: 'forbidden', status: 403 }], status: S.ACCESS_DENIED, text: /access denied/i },
    { errors: [{ path: OCP_VIRT_CHECK_PATHS.csv, error: 'x', status: 401 }], status: S.UNABLE_TO_VERIFY, text: /authentication failed/i }
  ];
  for (const { errors, status, text } of cases) {
    const r = classifyOcpVirtualization({ csvList: { items: [] }, hyperconvergedList: { items: [] }, errors });
    assert.equal(r.status, status);
    assert.notEqual(r.status, S.NOT_INSTALLED);
    assert.notEqual(r.status, S.READY);
    assert.match(r.message, text);
    assert.match(r.message, /does not mean it is missing/i);
  }
});

test('an unreachable API is "unable to verify" and says why', () => {
  const r = classifyOcpVirtualization({
    csvList: { items: [] },
    hyperconvergedList: { items: [] },
    errors: [{ path: OCP_VIRT_CHECK_PATHS.csv, error: 'OpenShift API timed out' }]
  });
  assert.equal(r.status, S.UNABLE_TO_VERIFY);
  assert.match(r.message, /timed out/);
});

test('one resource readable and the other not never certifies ready', () => {
  const r = classifyOcpVirtualization({
    csvList: csv(),
    hyperconvergedList: { items: [] },
    errors: [{ path: OCP_VIRT_CHECK_PATHS.hyperconverged, error: 'forbidden', status: 403 }]
  });
  // Superseded: was UNABLE_TO_VERIFY before 403 got its own status. Still never ready.
  assert.equal(r.status, S.ACCESS_DENIED);
  assert.notEqual(r.status, S.READY);
});

test('the check only reads two lists in openshift-cnv', () => {
  assert.match(OCP_VIRT_CHECK_PATHS.csv, /^\/apis\/operators\.coreos\.com\/v1alpha1\/namespaces\/openshift-cnv\/clusterserviceversions$/);
  assert.match(OCP_VIRT_CHECK_PATHS.hyperconverged, /^\/apis\/hco\.kubevirt\.io\/v1beta1\/namespaces\/openshift-cnv\/hyperconvergeds$/);
});

test('the server endpoint is GET-only, never logs or returns the token', () => {
  const server = fs.readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
  const start = server.indexOf("app.post('/api/openshift/virtualization-check'");
  const end = server.indexOf("app.post('/api/openshift/virt-discovery'", start);
  assert.ok(start > 0 && end > start, 'handler found');
  const handler = server.slice(start, end);
  // Phase 2: the runner is handed only the transport's GET. A 404 is classified (api_missing vs
  // unavailable) by the runner, not turned into an empty list here.
  assert.match(handler, /const \{ get \} = createOpenshiftTransport\(/);
  assert.match(handler, /runVirtualizationCheck\(\{ get \}\)/);
  assert.doesNotMatch(handler, /selfSubjectAccessReview|openshiftApiSendJson|method:\s*['"](POST|PUT|PATCH|DELETE)/i);
  assert.doesNotMatch(handler, /event\([^)]*token/i);
  assert.doesNotMatch(handler, /res\.json\([^)]*token/i);
  assert.doesNotMatch(handler, /return \{ items: \[\] \}/);
});

test('the VM form shows the prerequisite and its result is tied to the cluster it ran against', () => {
  const app = fs.readFileSync(path.join(HERE, '..', 'src', 'App.jsx'), 'utf8');
  assert.match(app, /\/api\/openshift\/virtualization-check/);
  // Phase 2: freshness is a salted in-memory fingerprint of host + token + TLS, not just the host.
  assert.match(app, /resultIsCurrent\(ocpVirtCheck, fingerprint\)/);
  assert.doesNotMatch(app, /ocpVirtCheck\.apiHost === connection\.apiHost/);
  const section = fs.readFileSync(path.join(HERE, '..', 'src', 'OpenshiftVirtDiscoverySection.jsx'), 'utf8');
  assert.match(section, /OpenShift Virtualization readiness/);
});
